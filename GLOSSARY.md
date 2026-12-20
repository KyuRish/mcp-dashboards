# Project board

The shared language for people and AI coordinating work on the board.

## Language

**Owner**:
The actor responsible for a ticket. Ownership alone does not mean work is happening now.
_Avoid_: Active worker

**Collaborator**:
An actor explicitly permitted to contribute to a ticket while its owner remains responsible. Permission alone does not mean they are working on it.
_Avoid_: Active worker

**Worker**:
An actor currently carrying out the ticket's implementation. A chat worker contributes under its own name while its owning chat remains responsible for the tickets it owns.

**Chat**:
An AI coordinator and the workers acting on its behalf. A sibling worker may review work it did not contribute to, but the review is marked as coming from the same chat.

**Claim**:
An agent's time-limited commitment to work on one ticket. It is distinct from responsibility for the ticket or permission to work on it.
_Avoid_: Assignment

**Waiting for pickup**:
Unfinished work that is ready for its authorized recipient to resume but has not been taken up yet.
_Avoid_: In progress, abandoned

**Claim expiry**:
The end of an agent's time-limited commitment, without implying the work was undone or abandoned.

**Flow WIP**:
Work that has started but has not finished, including paused and returned work. It is different from the number of actors actively working.
_Avoid_: Active-worker count

**Decision question**:
An unanswered request for a choice, information or permission needed to continue.
_Avoid_: Decision record

**Decision record**:
An attributed account of a choice and the work it applies to, including whether it replaces an earlier choice.
_Avoid_: Progress note, question

**Reported decision**:
A choice attributed to somebody other than its recorder. Reporting a choice does not confirm that attribution or grant the recorder extra authority.

**Governing decision**:
A choice currently applicable to the affected work. Governing describes applicability, not whether a human made the choice.

**Alignment**:
The explicit agreement between the current governing choice and a ticket's instructions and checks, including a reason when a part does not need to change.
_Avoid_: Acknowledgment, unrelated update

**Acceptance check**:
An observable condition for the work to satisfy. Its identity stays the same when the condition is edited.

**Check revision**:
A particular version of an acceptance condition or its proof requirement.

**Evidence**:
An actual observation supporting a particular check revision and its applicable requirements.
_Avoid_: Assertion, intention

**Review basis**:
The requirements, evidence and handed-in result that a reviewer actually examined.
_Avoid_: Whatever happens to be current at submission

**Project Manager**:
The one AI a person has appointed on a board to handle routine coordination: priorities, assignment of unstarted work, review routing, dropping duplicate or obsolete tickets and correcting delegated dependencies. It has no human or admin authority, cannot complete, approve or review work, and cannot change policy, roles or visibility.
_Avoid_: Admin, lead agent

**Appointment**:
A person's grant of the Project Manager role to the specific AI connection that requested it on one board. It ends when a person revokes it, when that connection restarts, or when the board is restored from its recovery copy.

**Drop**:
Taking a ticket out of the flow as unneeded while keeping its history, so a person can bring it back.
_Avoid_: Delete, cancel

**Protected dependency**:
A link between tickets that only a person may remove or replace.

**Delegated dependency**:
A link a person has allowed the Project Manager to correct.

**Person-set priority**:
A priority a person chose last. An AI may raise it but never lower it.
