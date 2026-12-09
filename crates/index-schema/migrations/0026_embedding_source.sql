-- Desktop and earlier headless writers do not attest to the source revision
-- of a chunk. Their vectors can be reused after projecting the current file.
ALTER TABLE embedding_chunks ADD COLUMN source_hash TEXT;
