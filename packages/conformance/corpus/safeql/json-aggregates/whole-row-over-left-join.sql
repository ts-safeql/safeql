--# setup
CREATE TABLE member (
    id SERIAL PRIMARY KEY,
    public_id VARCHAR(255) NOT NULL,
    username VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE member_method (
    id SERIAL PRIMARY KEY,
    member_id INTEGER NOT NULL REFERENCES member (id),
    name VARCHAR(255) NOT NULL,
    data JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

--# when jsonb_agg() collects the LEFT JOIN side row per group
--# then the rows are nullable elements with timestamps as strings
SELECT member.*, jsonb_agg(member_method)
FROM member
LEFT JOIN member_method ON member.id = member_method.member_id
GROUP BY member.id
--> { id: number; public_id: string; username: string; created_at: Date; updated_at: Date; jsonb_agg: ({ id: number; member_id: number; name: string; data: any; created_at: string; updated_at: string } | null)[] }
