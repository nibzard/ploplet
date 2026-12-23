-- Index rate_buckets expiry so cron cleanup does not full-scan the table.
CREATE INDEX IF NOT EXISTS rate_buckets_expiry ON rate_buckets(expires);
