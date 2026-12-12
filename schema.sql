CREATE TABLE IF NOT EXISTS revisions (
 revision INTEGER PRIMARY KEY,
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 library TEXT NOT NULL CHECK(json_valid(library))
);

-- Reports and owner questions never become part of a library snapshot.
CREATE TABLE IF NOT EXISTS feedback (
 id TEXT PRIMARY KEY NOT NULL,
 project TEXT NOT NULL,
 revision INTEGER NOT NULL REFERENCES revisions,
 received_revision INTEGER NOT NULL REFERENCES revisions CHECK(received_revision >= revision),
 created INTEGER NOT NULL DEFAULT (unixepoch()),
 item TEXT,
 kind TEXT NOT NULL CHECK(kind IN ('gap','conflict','suggestion','worked','friction','inconclusive')),
 lesson TEXT,
 evidence TEXT,
 question TEXT UNIQUE REFERENCES questions,
 status TEXT NOT NULL CHECK(status IN ('open','addressed','closed','noted')),
 decided INTEGER,
 version INTEGER NOT NULL DEFAULT 1,
 addressed_revision INTEGER REFERENCES revisions CHECK(addressed_revision > received_revision),
 addressed_item TEXT,
 addressed_hash TEXT,
 CHECK((status = 'addressed') = (addressed_revision IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS feedback_inbox ON feedback(status, created, id);
CREATE INDEX IF NOT EXISTS feedback_project ON feedback(project, created);

CREATE TABLE IF NOT EXISTS questions (
 id TEXT PRIMARY KEY NOT NULL,
 project TEXT NOT NULL,
 revision INTEGER NOT NULL REFERENCES revisions,
 item TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 prompt TEXT NOT NULL,
 source TEXT REFERENCES feedback,
 source_revision INTEGER REFERENCES revisions,
 created INTEGER NOT NULL DEFAULT (unixepoch()),
 expires INTEGER NOT NULL DEFAULT (unixepoch() + 14 * 86400),
 withdrawn INTEGER,
 CHECK((source IS NULL) = (source_revision IS NULL))
);
CREATE INDEX IF NOT EXISTS questions_project ON questions(project, expires);
CREATE INDEX IF NOT EXISTS questions_source ON questions(source, project);
CREATE INDEX IF NOT EXISTS questions_change ON questions(source_revision, item, project);
CREATE INDEX IF NOT EXISTS questions_date ON questions(created, id);
