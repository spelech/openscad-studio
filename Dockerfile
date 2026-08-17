# Stage 1: Build the Rust server
FROM rust:1.80-slim-bookworm AS builder

# Install build dependencies
RUN apt-get update && apt-get install -y \
    pkg-config \
    libssl-dev \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# For Docker builds, we can just compile the server crate directly
# without relying on the root Cargo workspace which would pull in tauri dependencies
COPY apps/server/Cargo.toml apps/server/Cargo.toml
# Mock the crate source
RUN mkdir -p apps/server/src && echo "fn main() {}" > apps/server/src/main.rs \
    && cd apps/server && cargo build --release || true

# Now copy the actual source code
COPY apps/server/src apps/server/src
RUN cd apps/server && cargo build --release

# Stage 2: Final runtime image
FROM debian:bookworm-slim

# Install OpenSCAD
RUN apt-get update && apt-get install -y \
    openscad \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy the compiled Rust binary
COPY --from=builder /app/apps/server/target/release/openscad-studio-server /app/openscad-studio-server

# Expose the Axum server port
EXPOSE 3000

ENV RUST_LOG=info

# Run the server
CMD ["/app/openscad-studio-server"]
