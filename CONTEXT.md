# Sesh

Sesh discovers, mirrors, searches, and resumes coding-agent sessions across local and remote hosts.

## Language

**Session working directory**:
The absolute directory in which an agent session took place and which should be restored when resuming it.
_Avoid_: Canonical path, session path, project path

**Trace location**:
The location of a session's transcript in sesh's mirrored trace store.
_Avoid_: Session path, working directory
