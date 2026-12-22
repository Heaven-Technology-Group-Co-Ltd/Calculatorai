FROM rust:1.99.1-bookworm AS build
WORKDIR /srv
COPY Cargo.toml Cargo.lock ./
COPY src src
COPY tests tests
RUN rustup component add rustfmt clippy && cargo fmt --check && \
    cargo clippy --locked --all-targets -- -D warnings && \
    cargo test --locked && cargo build --release --locked

FROM debian:bookworm-slim
COPY --from=build /srv/target/release/calculatorai-status /usr/local/bin/calculatorai-status
ENV STATUS_BIND=container
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/calculatorai-status"]
