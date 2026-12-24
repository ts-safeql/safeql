ARG POSTGRES_VERSION
FROM postgres:${POSTGRES_VERSION}
ARG POSTGRES_VERSION
ARG TARGETARCH
ARG PG_JSONSCHEMA_VERSION=0.3.4
ADD https://github.com/supabase/pg_jsonschema/releases/download/v${PG_JSONSCHEMA_VERSION}/pg_jsonschema-v${PG_JSONSCHEMA_VERSION}-pg${POSTGRES_VERSION}-${TARGETARCH}-linux-gnu.deb /tmp/pg_jsonschema.deb
RUN dpkg --install /tmp/pg_jsonschema.deb && rm /tmp/pg_jsonschema.deb
