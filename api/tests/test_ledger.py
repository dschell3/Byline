"""SCRUM-69: the database itself refuses to change or remove ledger rows.

These tests talk to a real Postgres, because the trigger lives there. They
run when DATABASE_URL is set (locally, against the Docker database after
``alembic upgrade head``) and skip otherwise (CI has no Postgres yet).
Every test runs inside a transaction that is rolled back, so nothing is left
in the database afterwards.
"""

import os
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, func, select, text, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

import points
import ratelimit
from db import as_psycopg_url, get_db
from main import app
from models import (
    AssessmentCriterion,
    Assignment,
    Membership,
    Organization,
    Person,
    PointsLedger,
    Review,
    ReviewCriterionScore,
    Submission,
)
from routers.me import NO_MEMBERSHIP
from security import hash_password

pytestmark = pytest.mark.skipif(
    not os.environ.get("DATABASE_URL"), reason="needs a Postgres at DATABASE_URL"
)


@pytest.fixture
def session() -> Iterator[Session]:
    """A session inside one outer transaction that is rolled back at the end."""
    engine = create_engine(as_psycopg_url(os.environ["DATABASE_URL"]))
    with engine.connect() as connection:
        outer = connection.begin()
        trigger_exists = connection.execute(
            text("SELECT 1 FROM pg_trigger WHERE tgname = 'points_ledger_no_update_delete'")
        ).scalar()
        if not trigger_exists:
            outer.rollback()
            pytest.skip("run `alembic upgrade head` first; the ledger trigger is missing")

        # create_savepoint: session.commit()/rollback() act on a SAVEPOINT, so a
        # statement the trigger rejects does not poison the outer transaction.
        with Session(bind=connection, join_transaction_mode="create_savepoint") as session:
            yield session
        outer.rollback()


PASSWORD = "correct horse battery staple"


@pytest.fixture
def membership(session: Session) -> Membership:
    """One member of one organization, the minimum a ledger row needs."""
    org = Organization(name="Emerson Empire", slug="emerson")
    person = Person(
        email="amara.okafor@example.com",
        full_name="Amara Okafor",
        password_hash=hash_password(PASSWORD),
    )
    session.add_all([org, person])
    session.flush()
    member = Membership(person_id=person.id, organization_id=org.id, role="member")
    session.add(member)
    session.flush()
    return member


def award(session: Session, membership: Membership, amount: int, reason: str) -> PointsLedger:
    """Insert one ledger row and return it with its id populated."""
    row = PointsLedger(
        membership_id=membership.id, amount=amount, reason=reason, actor_type="system"
    )
    session.add(row)
    session.flush()
    return row


def total_for(session: Session, membership: Membership) -> int:
    """A member's points are the SUM of their ledger rows, nothing else."""
    return session.scalar(
        select(func.coalesce(func.sum(PointsLedger.amount), 0)).where(
            PointsLedger.membership_id == membership.id
        )
    )


def test_update_is_rejected(session: Session, membership: Membership) -> None:
    """UPDATE on a ledger row raises, so points can never be quietly changed."""
    row = award(session, membership, 10, "Competitor audit approved")
    with pytest.raises(DBAPIError, match="append-only"):
        with session.begin_nested():
            session.execute(update(PointsLedger).where(PointsLedger.id == row.id).values(amount=99))


def test_delete_is_rejected(session: Session, membership: Membership) -> None:
    """DELETE on a ledger row raises, so history can never disappear."""
    row = award(session, membership, 10, "Competitor audit approved")
    with pytest.raises(DBAPIError, match="append-only"):
        with session.begin_nested():
            session.execute(delete(PointsLedger).where(PointsLedger.id == row.id))


def test_correction_is_a_reversing_insert(session: Session, membership: Membership) -> None:
    """A correction is a new row that points at the row it reverses; the original is untouched."""
    original = award(session, membership, 10, "Competitor audit approved")

    correction = PointsLedger(
        membership_id=membership.id,
        amount=-10,
        reason="Approved by mistake, reversed",
        actor_type="person",
        actor_id=membership.id,
        reverses_ledger_id=original.id,
    )
    session.add(correction)
    session.flush()

    rows = session.scalars(
        select(PointsLedger).where(PointsLedger.membership_id == membership.id)
    ).all()
    assert len(rows) == 2
    assert correction.reverses_ledger_id == original.id
    session.refresh(original)
    assert original.amount == 10


def test_total_is_the_sum_of_ledger_rows(session: Session, membership: Membership) -> None:
    """The member's total follows the ledger before and after a correction."""
    assert total_for(session, membership) == 0

    first = award(session, membership, 10, "Competitor audit approved")
    award(session, membership, 5, "Weekly check-in")
    assert total_for(session, membership) == 15

    session.add(
        PointsLedger(
            membership_id=membership.id,
            amount=-10,
            reason="Reversed",
            actor_type="system",
            reverses_ledger_id=first.id,
        )
    )
    session.flush()
    assert total_for(session, membership) == 5


# --- SCRUM-29: the ledger read back for P15 ------------------------------------


def submitted(session: Session, membership: Membership, title: str) -> Submission:
    """An assignment and one submitted version, so a ledger row has work to point at."""
    assignment = Assignment(
        organization_id=membership.organization_id,
        created_by_membership_id=membership.id,
        title=title,
        points_value=20,
        late_policy="accepted_full_points",
    )
    session.add(assignment)
    session.flush()
    row = Submission(
        assignment_id=assignment.id, membership_id=membership.id, version=1, status="approved"
    )
    session.add(row)
    session.flush()
    return row


def test_awarded_points_is_the_review_score(session: Session, membership: Membership) -> None:
    work = submitted(session, membership, "Moodboard")
    review = Review(
        submission_id=work.id,
        actor_type="person",
        actor_id=membership.id,
        decision="approved",
        is_final=True,
    )
    session.add(review)
    session.flush()
    assert points.awarded_points(session, review) == 0  # nothing scored yet
    criteria = [
        AssessmentCriterion(
            assignment_id=work.assignment_id, position=i, text=f"c{i}", max_points=5
        )
        for i in (1, 2, 3)
    ]
    session.add_all(criteria)
    session.flush()
    session.add_all(
        ReviewCriterionScore(review_id=review.id, criterion_id=c.id, score=s)
        for c, s in zip(criteria, (5, 3, 4), strict=True)
    )
    session.flush()
    assert points.awarded_points(session, review) == 12


def test_ledger_for_sums_the_rows_and_names_each_one(
    session: Session, membership: Membership
) -> None:
    work = submitted(session, membership, "Moodboard for the donation page")
    awarded = PointsLedger(
        membership_id=membership.id,
        submission_id=work.id,
        amount=12,
        reason="Approved: Moodboard for the donation page",
        actor_type="person",
        actor_id=membership.id,
    )
    session.add(awarded)
    session.flush()
    late = PointsLedger(
        membership_id=membership.id,
        submission_id=work.id,
        amount=-3,
        reason="Late penalty: Moodboard for the donation page",
        actor_type="system",
    )
    session.add(late)
    session.flush()
    correction = PointsLedger(
        membership_id=membership.id,
        submission_id=work.id,
        reverses_ledger_id=late.id,
        amount=3,
        reason="Correction: the deadline had been extended",
        actor_type="person",
        actor_id=membership.id,
    )
    session.add(correction)
    session.flush()

    result = points.ledger_for(session, membership)

    assert result.total == 12
    assert result.approved_pieces == 1
    assert result.requirement is None
    assert [e.kind for e in result.entries] == ["correction", "penalty", "award"]  # newest first
    first = result.entries[-1]
    assert first.assignment_title == "Moodboard for the donation page"
    assert first.assignment_id == work.assignment_id
    assert first.submission_id == work.id
    assert first.awarded_by == "Amara Okafor"
    penalty = result.entries[1]
    assert penalty.awarded_by is None  # a system row
    assert result.entries[0].reverses_ledger_id == late.id


def test_ledger_for_with_nothing_earned(session: Session, membership: Membership) -> None:
    result = points.ledger_for(session, membership)
    assert (result.total, result.approved_pieces, result.entries) == (0, 0, [])


@pytest.fixture
def client(session: Session, membership: Membership) -> Iterator[TestClient]:
    def override_db() -> Iterator[Session]:
        yield session

    app.dependency_overrides[get_db] = override_db
    ratelimit.by_account._events.clear()
    ratelimit.by_ip._events.clear()
    try:
        yield TestClient(app, base_url="https://testserver")
    finally:
        app.dependency_overrides.clear()


def test_me_points_answers_for_the_signed_in_member(
    client: TestClient, session: Session, membership: Membership
) -> None:
    award(session, membership, 8, "Extra: ran the cohort stand-up for two weeks")
    assert client.get("/me/points").status_code == 401
    r = client.post(
        "/auth/sign-in", json={"email": "amara.okafor@example.com", "password": PASSWORD}
    )
    assert r.status_code == 200
    r = client.get("/me/points")
    assert r.status_code == 200
    assert r.headers["cache-control"] == "no-store"
    body = r.json()
    assert body["total"] == 8
    assert body["requirement"] is None
    assert body["entries"][0]["reason"] == "Extra: ran the cohort stand-up for two weeks"
    assert body["entries"][0]["kind"] == "award"


def test_me_points_is_404_without_a_membership(client: TestClient, session: Session) -> None:
    loner = Person(
        email="loner@example.com", full_name="No Org", password_hash=hash_password(PASSWORD)
    )
    session.add(loner)
    session.flush()
    client.post("/auth/sign-in", json={"email": "loner@example.com", "password": PASSWORD})
    r = client.get("/me/points")
    assert r.status_code == 404
    assert r.json()["detail"] == NO_MEMBERSHIP
