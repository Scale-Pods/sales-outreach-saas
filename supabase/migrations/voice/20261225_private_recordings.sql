-- Call recordings: make the bucket private.
-- Run AFTER the release that carries this file is live: the older app hands out public links, which stop
-- working here. The newer app plays recordings through /api/voice/recordings/<call>, for signed-in members.
-- Safe to run more than once. To undo: set public = true.
update storage.buckets set public = false where id = 'voice-recordings';
