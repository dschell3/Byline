"""SCRUM-28: insert ledger entries when a final review approves work."""

from sqlalchemy import select
from sqlalchemy.orm import Session

import points
from late_policy import late_penalty_ledger_row
from models import Assignment, Membership, PointsLedger, Review, Submission


def award_for_review(
    db: Session,
    submission: Submission,
    review: Review,
    author: Membership,
) -> None:
    """Add an award and any late penalty in the review's transaction."""
    assignment = db.get(Assignment, submission.assignment_id)
    if assignment is None:
        raise ValueError("Submission has no assignment")

    awarded_amount = points.awarded_points(db, review)
    award = PointsLedger(
        membership_id=submission.membership_id,
        submission_id=submission.id,
        amount=awarded_amount,
        reason=f"Approved: {assignment.title}",
        actor_type="person",
        actor_id=author.id,
    )
    db.add(award)

    # Resubmissions keep the lateness of the very first hand-in.
    first_at = db.scalar(
        select(Submission.submitted_at).where(
            Submission.assignment_id == submission.assignment_id,
            Submission.membership_id == submission.membership_id,
            Submission.version == 1,
        )
    )
    if first_at is None:
        raise ValueError("First submission version is missing")

    penalty = late_penalty_ledger_row(assignment, submission, first_at, awarded_amount)
    if penalty is not None:
        penalty.reason = f"Late penalty: {assignment.title}"
        db.add(penalty)

    db.flush()


def reverse_entry(
    db: Session,
    original_id: int,
    actor: Membership,
    reason: str,
) -> PointsLedger:
    """Reverse one ledger entry with a new row, preserving the original."""
    reason = reason.strip()
    if not reason:
        raise ValueError("A correction needs a reason")
    if actor.role not in ("supervisor", "admin"):
        raise ValueError("Only a supervisor or admin can correct points")

    # Lock the original while checking for an existing reversal.
    original = db.scalar(
        select(PointsLedger).where(PointsLedger.id == original_id).with_for_update()
    )
    if original is None:
        raise ValueError("Original ledger entry not found")

    owner = db.get(Membership, original.membership_id)
    if owner is None or owner.organization_id != actor.organization_id:
        raise ValueError("Cannot correct points in another organization")

    already_reversed = db.scalar(
        select(PointsLedger.id).where(PointsLedger.reverses_ledger_id == original.id)
    )
    if already_reversed is not None:
        raise ValueError("This ledger entry was already reversed")

    correction = PointsLedger(
        membership_id=original.membership_id,
        submission_id=original.submission_id,
        reverses_ledger_id=original.id,
        amount=-original.amount,
        reason=f"Correction: {reason}",
        actor_type="person",
        actor_id=actor.id,
    )
    db.add(correction)
    db.flush()
    return correction
