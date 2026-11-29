"""A member's points (SCRUM-29, P15): the ledger read back.

The total is the SUM of the member's ``points_ledger`` rows on every read,
never a stored number. Every row traces to the submission that earned it;
a correction is its own row with a reason. ``awarded_points`` is the one
place the amount an approval awards is decided (SCRUM-28 writes it), so a
different rule from the client is a one-function change.
"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session, aliased

from models import (
    Assignment,
    Membership,
    Person,
    PointsLedger,
    Review,
    ReviewCriterionScore,
    Submission,
)

EntryKind = Literal["award", "penalty", "correction"]


def awarded_points(db: Session, review: Review) -> int:
    """What an approval awards: the review score, the sum of its criterion scores."""
    return db.scalar(
        select(func.coalesce(func.sum(ReviewCriterionScore.score), 0)).where(
            ReviewCriterionScore.review_id == review.id
        )
    )


class EntryOut(BaseModel):
    id: int
    amount: int
    reason: str
    created_at: datetime
    kind: EntryKind
    assignment_id: int | None
    assignment_title: str | None
    submission_id: int | None
    # The person who awarded it; None for a system row such as a late penalty.
    awarded_by: str | None
    reverses_ledger_id: int | None


class PointsResponse(BaseModel):
    total: int
    approved_pieces: int
    # The cohort's completion requirement. Nothing sets one yet, so this is None
    # and the page shows the total alone rather than a bar against nothing.
    requirement: int | None
    entries: list[EntryOut]


def kind_of(row: PointsLedger) -> EntryKind:
    if row.reverses_ledger_id is not None:
        return "correction"
    return "penalty" if row.amount < 0 else "award"


def ledger_for(db: Session, member: Membership) -> PointsResponse:
    """Everything P15 shows for ``member``, newest entry first."""
    actor = aliased(Membership)
    rows = db.execute(
        select(PointsLedger, Submission.assignment_id, Assignment.title, Person.full_name)
        .outerjoin(Submission, Submission.id == PointsLedger.submission_id)
        .outerjoin(Assignment, Assignment.id == Submission.assignment_id)
        .outerjoin(
            actor, (PointsLedger.actor_type == "person") & (actor.id == PointsLedger.actor_id)
        )
        .outerjoin(Person, Person.id == actor.person_id)
        .where(PointsLedger.membership_id == member.id)
        .order_by(PointsLedger.created_at.desc(), PointsLedger.id.desc())
    ).all()
    entries = [
        EntryOut(
            id=row.id,
            amount=row.amount,
            reason=row.reason,
            created_at=row.created_at,
            kind=kind_of(row),
            assignment_id=assignment_id,
            assignment_title=title,
            submission_id=row.submission_id,
            awarded_by=name,
            reverses_ledger_id=row.reverses_ledger_id,
        )
        for row, assignment_id, title, name in rows
    ]
    approved = {e.submission_id for e in entries if e.kind == "award" and e.submission_id}
    return PointsResponse(
        total=sum(e.amount for e in entries),
        approved_pieces=len(approved),
        requirement=None,
        entries=entries,
    )
