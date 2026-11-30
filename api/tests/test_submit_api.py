"""SCRUM-19: real submission API tests against PostgreSQL.

Each test runs inside a transaction that is rolled back afterward.
"""

import os
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

import ratelimit
import sessions
from db import as_psycopg_url, get_db
from main import app
from models import (
    Assignment,
    Membership,
    Organization,
    Person,
    Review,
    StoredFile,
    Submission,
    Team,
)
from routers.submit_work import FILES_NOT_READY
from security import hash_password
from sessions import NOT_ALLOWED

pytestmark = pytest.mark.skipif(
    not os.environ.get("DATABASE_URL"),
    reason="needs PostgreSQL at DATABASE_URL",
)

PASSWORD = "correct horse battery staple"
MEMBER = "member.scrum19@example.com"
OTHER_MEMBER = "other.scrum19@example.com"
SUPERVISOR = "supervisor.scrum19@example.com"
OUTSIDER = "outsider.scrum19@example.com"


@dataclass(frozen=True)
class World:
    assignment_id: int
    member_id: int


@pytest.fixture
def db() -> Iterator[Session]:
    engine = create_engine(as_psycopg_url(os.environ["DATABASE_URL"]))

    with engine.connect() as connection:
        outer = connection.begin()
        session = Session(
            bind=connection,
            join_transaction_mode="create_savepoint",
        )

        try:
            yield session
        finally:
            session.close()
            outer.rollback()

    engine.dispose()


def create_membership(
    db: Session,
    org: Organization,
    email: str,
    role: str,
    team: Team | None = None,
) -> Membership:
    person = Person(
        email=email,
        full_name=email.split("@")[0],
        password_hash=hash_password(PASSWORD),
    )
    db.add(person)
    db.flush()

    membership = Membership(
        person_id=person.id,
        organization_id=org.id,
        role=role,
        team_id=team.id if team else None,
    )
    db.add(membership)
    db.flush()
    return membership


@pytest.fixture
def world(db: Session) -> World:
    org = Organization(name="SCRUM-19 Test Org", slug="scrum19-test")
    outside_org = Organization(
        name="SCRUM-19 Outside Org",
        slug="scrum19-outside",
    )
    db.add_all([org, outside_org])
    db.flush()

    team = Team(organization_id=org.id, name="Design")
    db.add(team)
    db.flush()

    supervisor = create_membership(db, org, SUPERVISOR, "supervisor", team)
    member = create_membership(db, org, MEMBER, "member", team)
    create_membership(db, org, OTHER_MEMBER, "member", team)
    create_membership(db, outside_org, OUTSIDER, "member")

    assignment = Assignment(
        organization_id=org.id,
        created_by_membership_id=supervisor.id,
        recipient_membership_ids=[member.id],
        title="SCRUM-19 Test Assignment",
        points_value=15,
        is_mandatory=True,
        late_policy="accepted_full_points",
        due_at=sessions.now() + timedelta(days=1),
    )
    db.add(assignment)
    db.flush()

    return World(
        assignment_id=assignment.id,
        member_id=member.id,
    )


@pytest.fixture
def client(db: Session, world: World) -> Iterator[TestClient]:
    def override_db() -> Iterator[Session]:
        yield db

    app.dependency_overrides[get_db] = override_db
    ratelimit.by_account._events.clear()
    ratelimit.by_ip._events.clear()

    try:
        with TestClient(app, base_url="https://testserver") as test_client:
            yield test_client
    finally:
        app.dependency_overrides.clear()


def sign_in(client: TestClient, email: str = MEMBER) -> None:
    response = client.post(
        "/auth/sign-in",
        json={"email": email, "password": PASSWORD},
    )
    assert response.status_code == 200


def submit(
    client: TestClient,
    world: World,
    kind: str = "text",
    content: str = "My completed assignment",
) -> Response:
    return client.post(
        f"/assignments/{world.assignment_id}/submissions",
        json={"kind": kind, "content": content},
    )


@pytest.mark.parametrize(
    ("kind", "content"),
    [
        ("text", "My completed assignment"),
        ("link", "https://example.com/my-work"),
        ("pr", "https://github.com/owner/repo/pull/123"),
    ],
)
def test_successful_submission_is_saved(
    client: TestClient,
    db: Session,
    world: World,
    kind: str,
    content: str,
) -> None:
    sign_in(client)
    response = submit(client, world, kind, content)

    assert response.status_code == 201, response.text

    result = response.json()
    assert result["assignment_id"] == world.assignment_id
    assert result["version"] == 1
    assert result["kind"] == kind
    assert result["content"] == content
    assert result["status"] == "submitted"
    assert response.headers["cache-control"] == "no-store"

    saved = db.get(Submission, result["id"])
    assert saved is not None
    assert saved.membership_id == world.member_id
    assert saved.assignment_id == world.assignment_id
    assert saved.submission_kind == kind
    assert saved.content == content

    history = client.get(f"/submissions/{result['id']}")
    assert history.status_code == 200, history.text
    version = history.json()["versions"][0]
    assert version["submission_kind"] == kind
    assert version["content"] == content


def test_submission_updates_my_work(
    client: TestClient,
    world: World,
) -> None:
    sign_in(client)
    submitted = submit(client, world)
    assert submitted.status_code == 201

    response = client.get("/me/work")
    assert response.status_code == 200

    items = [
        item
        for group in response.json()["groups"]
        for item in group["items"]
        if item["id"] == world.assignment_id
    ]

    assert len(items) == 1
    assert items[0]["status"] == "submitted"
    assert items[0]["submission_id"] == submitted.json()["id"]


def test_duplicate_submission_is_rejected(
    client: TestClient,
    db: Session,
    world: World,
) -> None:
    sign_in(client)

    first = submit(client, world)
    second = submit(client, world)

    assert first.status_code == 201
    assert second.status_code == 409

    saved = db.scalars(
        select(Submission).where(Submission.assignment_id == world.assignment_id)
    ).all()
    assert len(saved) == 1


def test_signed_out_user_cannot_submit(
    client: TestClient,
    world: World,
) -> None:
    response = submit(client, world)
    assert response.status_code == 401


@pytest.mark.parametrize(
    "email",
    [OTHER_MEMBER, SUPERVISOR, OUTSIDER],
)
def test_unassigned_users_cannot_submit(
    client: TestClient,
    world: World,
    email: str,
) -> None:
    sign_in(client, email)
    response = submit(client, world)

    assert response.status_code == 403
    assert response.json() == {"detail": NOT_ALLOWED}


def test_missing_assignment_is_forbidden(
    client: TestClient,
) -> None:
    sign_in(client)

    response = client.post(
        "/assignments/999999999/submissions",
        json={"kind": "text", "content": "Hello"},
    )
    assert response.status_code == 403


def test_closed_deadline_rejects_submission(
    client: TestClient,
    db: Session,
    world: World,
) -> None:
    assignment = db.get(Assignment, world.assignment_id)
    assignment.due_at = sessions.now() - timedelta(days=1)
    assignment.late_policy = "not_accepted"
    db.flush()

    sign_in(client)
    response = submit(client, world)

    assert response.status_code == 409


def test_allowed_late_work_is_accepted(
    client: TestClient,
    db: Session,
    world: World,
) -> None:
    assignment = db.get(Assignment, world.assignment_id)
    assignment.due_at = sessions.now() - timedelta(hours=1)
    assignment.late_policy = "accepted_half_points"
    assignment.late_cutoff_hours = 48
    db.flush()

    sign_in(client)
    response = submit(client, world)

    assert response.status_code == 201, response.text

    groups = client.get("/me/work").json()["groups"]
    item = next(
        item for group in groups for item in group["items"] if item["id"] == world.assignment_id
    )
    assert item["handed_in_late"] is True


@pytest.mark.parametrize(
    ("kind", "content"),
    [
        ("text", "  "),
        ("text", "a" * 20001),
        ("link", "not-a-url"),
        ("pr", "https://github.com/owner/repo/issues/12"),
        ("file", "assignment.pdf"),
    ],
)
def test_invalid_payloads_are_rejected(
    client: TestClient,
    db: Session,
    world: World,
    kind: str,
    content: str,
) -> None:
    sign_in(client)
    response = submit(client, world, kind, content)

    assert response.status_code == 422

    saved = db.scalars(
        select(Submission).where(Submission.assignment_id == world.assignment_id)
    ).all()
    assert saved == []


# --- SCRUM-83: file submissions ----------------------------------------------------------


def stored(
    db: Session, uploader_id: int, status: str = "complete", name: str = "a.pdf"
) -> StoredFile:
    org_id = db.get(Membership, uploader_id).organization_id  # type: ignore[union-attr]
    row = StoredFile(
        organization_id=org_id,
        uploaded_by_membership_id=uploader_id,
        key=f"org-{org_id}/{name}",
        name=name,
        content_type="application/pdf",
        size_bytes=10,
        status=status,
        completed_at=sessions.now() if status == "complete" else None,
    )
    db.add(row)
    db.flush()
    return row


def submit_files(client: TestClient, world: World, file_ids: list[int], note: str = "") -> Response:
    return client.post(
        f"/assignments/{world.assignment_id}/submissions",
        json={"kind": "file", "file_ids": file_ids, "content": note},
    )


def test_file_submission_writes_the_keys_in_order(
    client: TestClient, db: Session, world: World
) -> None:
    first = stored(db, world.member_id, name="brief.pdf")
    second = stored(db, world.member_id, name="sources.pdf")
    sign_in(client)

    response = submit_files(client, world, [second.id, first.id], note="Brief and sources.")
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["kind"] == "file"
    assert body["file_ids"] == [second.id, first.id]
    assert body["content"] == "Brief and sources."

    saved = db.get(Submission, body["id"])
    assert saved is not None
    assert saved.submission_kind == "file"
    assert saved.file_keys == [second.key, first.key]
    assert saved.content == "Brief and sources."


def test_file_submission_without_a_note_stores_null_content(
    client: TestClient, db: Session, world: World
) -> None:
    row = stored(db, world.member_id)
    sign_in(client)
    response = submit_files(client, world, [row.id])
    assert response.status_code == 201, response.text
    saved = db.get(Submission, response.json()["id"])
    assert saved is not None and saved.content is None


def test_file_submission_refuses_pending_foreign_and_missing_files(
    client: TestClient, db: Session, world: World
) -> None:
    pending = stored(db, world.member_id, status="pending", name="pending.pdf")
    other = db.scalar(select(Membership).join(Person).where(Person.email == OTHER_MEMBER))
    assert other is not None
    foreign = stored(db, other.id, name="foreign.pdf")
    mine = stored(db, world.member_id, name="mine.pdf")
    sign_in(client)

    for ids in ([pending.id], [foreign.id], [mine.id + 100_000], [mine.id, foreign.id]):
        response = submit_files(client, world, ids)
        assert response.status_code == 422, ids
        assert response.json()["detail"] == FILES_NOT_READY

    assert db.scalars(select(Submission)).all() == []


def test_text_submissions_still_carry_no_files(
    client: TestClient, db: Session, world: World
) -> None:
    sign_in(client)
    response = submit(client, world)
    assert response.status_code == 201
    assert response.json()["file_ids"] == []
    saved = db.get(Submission, response.json()["id"])
    assert saved is not None and saved.file_keys is None


# --- SCRUM-21: resubmission ----------------------------------------------------------------


def request_changes(db: Session, submission_id: int, reason: str = "Add the phone frames.") -> None:
    """What a supervisor's review does: a final changes-requested review, status cached."""
    db.add(
        Review(
            submission_id=submission_id,
            actor_type="person",
            decision="changes_requested",
            reason=reason,
            is_final=True,
        )
    )
    db.get(Submission, submission_id).status = "changes_requested"
    db.flush()


def test_resubmit_after_changes_requested_makes_version_two(
    client: TestClient,
    db: Session,
    world: World,
) -> None:
    sign_in(client)
    first = submit(client, world, content="First try")
    assert first.status_code == 201
    request_changes(db, first.json()["id"])
    before = db.get(Submission, first.json()["id"])
    v1 = (before.version, before.content, before.submission_kind, before.submitted_at)

    second = submit(client, world, content="Second try")

    assert second.status_code == 201, second.text
    assert second.json()["version"] == 2
    assert second.json()["status"] == "submitted"

    rows = db.scalars(
        select(Submission)
        .where(Submission.assignment_id == world.assignment_id)
        .order_by(Submission.version)
    ).all()
    assert [r.version for r in rows] == [1, 2]
    db.refresh(rows[0])
    assert (rows[0].version, rows[0].content, rows[0].submission_kind, rows[0].submitted_at) == v1
    assert rows[0].status == "changes_requested"

    history = client.get(f"/submissions/{second.json()['id']}")
    assert history.status_code == 200
    assert [v["version"] for v in history.json()["versions"]] == [1, 2]


def test_resubmit_puts_it_back_under_submitted_on_my_work(
    client: TestClient,
    db: Session,
    world: World,
) -> None:
    sign_in(client)
    first = submit(client, world)
    request_changes(db, first.json()["id"])
    second = submit(client, world, content="Fixed")

    items = [
        item
        for group in client.get("/me/work").json()["groups"]
        for item in group["items"]
        if item["id"] == world.assignment_id
    ]
    assert items[0]["status"] == "submitted"
    assert items[0]["submission_id"] == second.json()["id"]


@pytest.mark.parametrize("status", ["submitted", "approved"])
def test_resubmit_refused_unless_changes_were_requested(
    client: TestClient,
    db: Session,
    world: World,
    status: str,
) -> None:
    sign_in(client)
    first = submit(client, world)
    db.get(Submission, first.json()["id"]).status = status
    db.flush()

    assert submit(client, world, content="Again").status_code == 409


def test_resubmit_after_the_deadline_is_accepted(
    client: TestClient,
    db: Session,
    world: World,
) -> None:
    sign_in(client)
    first = submit(client, world)
    request_changes(db, first.json()["id"])
    assignment = db.get(Assignment, world.assignment_id)
    assignment.due_at = sessions.now() - timedelta(days=1)
    assignment.late_policy = "not_accepted"
    db.flush()

    assert submit(client, world, content="Late fix").status_code == 201


def test_the_member_sees_the_reviewers_reason_but_not_ai_drafts(
    client: TestClient,
    db: Session,
    world: World,
) -> None:
    """SCRUM-27: the reason reaches P13 and P14 through GET /submissions/{id}."""
    sign_in(client)
    first = submit(client, world)
    request_changes(db, first.json()["id"], reason="Show the empty state.")
    db.add(
        Review(
            submission_id=first.json()["id"],
            actor_type="system",
            decision="approved",
            is_final=False,
        )
    )
    db.flush()

    history = client.get(f"/submissions/{first.json()['id']}")
    assert history.status_code == 200
    (version,) = history.json()["versions"]
    assert [r["reason"] for r in version["reviews"]] == ["Show the empty state."]
