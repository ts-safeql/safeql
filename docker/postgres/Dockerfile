ARG POSTGRES_VERSION

FROM scratch AS pg16-amd64
ADD --checksum=sha256:0135e1df71032880ff52a5e51a787a08cf724e5c3a4b455bba9a22ecd368fb68 https://github.com/supabase/pg_jsonschema/releases/download/v0.3.4/pg_jsonschema-v0.3.4-pg16-amd64-linux-gnu.deb /pg_jsonschema.deb

FROM scratch AS pg16-arm64
ADD --checksum=sha256:28496d630b5c99415e77680d6d5a522f67be43170b30fbef376caeab9966dd74 https://github.com/supabase/pg_jsonschema/releases/download/v0.3.4/pg_jsonschema-v0.3.4-pg16-arm64-linux-gnu.deb /pg_jsonschema.deb

FROM scratch AS pg17-amd64
ADD --checksum=sha256:4c339c178a7396b4076fb1eb5ffe3430bafd3d5f92fb6c917ad49860237db6c9 https://github.com/supabase/pg_jsonschema/releases/download/v0.3.4/pg_jsonschema-v0.3.4-pg17-amd64-linux-gnu.deb /pg_jsonschema.deb

FROM scratch AS pg17-arm64
ADD --checksum=sha256:312f3b6b7b0e9f4d55c1ecd7b16c774da62482869e64745594b8c0f8af753414 https://github.com/supabase/pg_jsonschema/releases/download/v0.3.4/pg_jsonschema-v0.3.4-pg17-arm64-linux-gnu.deb /pg_jsonschema.deb

FROM scratch AS pg18-amd64
ADD --checksum=sha256:5c7fe6c810835e4242fb0365b57581c0009b0155200dd4f1266cee434295732f https://github.com/supabase/pg_jsonschema/releases/download/v0.3.4/pg_jsonschema-v0.3.4-pg18-amd64-linux-gnu.deb /pg_jsonschema.deb

FROM scratch AS pg18-arm64
ADD --checksum=sha256:49355efc355cb8815ae482551b64598b0752f3b8cbc7a9d201bc66a91714e254 https://github.com/supabase/pg_jsonschema/releases/download/v0.3.4/pg_jsonschema-v0.3.4-pg18-arm64-linux-gnu.deb /pg_jsonschema.deb

FROM pg${POSTGRES_VERSION}-${TARGETARCH} AS extension

FROM postgres:${POSTGRES_VERSION}
COPY --from=extension /pg_jsonschema.deb /tmp/pg_jsonschema.deb
RUN dpkg --install /tmp/pg_jsonschema.deb && rm /tmp/pg_jsonschema.deb
