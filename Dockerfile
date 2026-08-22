# Stage 1: Build the React web frontend
FROM node:20-slim AS ui-builder

RUN corepack enable && corepack prepare pnpm@10.12.4 --activate

WORKDIR /app

# Copy dependency definitions
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/ui/package.json ./apps/ui/
COPY apps/web/package.json ./apps/web/
COPY packages/shared/package.json ./packages/shared/

# Install dependencies
RUN pnpm install --frozen-lockfile

# Copy source code and build UI
COPY packages ./packages
COPY apps/ui ./apps/ui
RUN pnpm --filter ui build

# Stage 2: Build the Rust server
FROM rust:slim-bookworm AS server-builder

RUN apt-get update && apt-get install -y \
    pkg-config \
    libssl-dev \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/apps/server

# Copy server crate and build independently
COPY apps/server ./
RUN cargo build --release

# Stage 3: Final runtime image
FROM debian:bookworm-slim

# Install OpenSCAD dependencies and helper tools
RUN apt-get update && apt-get install -y \
    openscad \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install modern OpenSCAD snapshot with Manifold (--backend=manifold) support
ARG OPENSCAD_VERSION=2026.03.16
RUN curl -fSL -o /tmp/openscad.AppImage "https://files.openscad.org/snapshots/OpenSCAD-${OPENSCAD_VERSION}-x86_64.AppImage" && \
    chmod +x /tmp/openscad.AppImage && \
    mkdir -p /opt && cd /opt && /tmp/openscad.AppImage --appimage-extract > /dev/null && \
    mv squashfs-root openscad && \
    rm /tmp/openscad.AppImage && \
    ln -sf /opt/openscad/AppRun /usr/local/bin/openscad

WORKDIR /app

# Copy compiled Rust server binary
COPY --from=server-builder /app/apps/server/target/release/openscad-studio-server /app/openscad-studio-server

# Copy built frontend assets
COPY --from=ui-builder /app/apps/ui/dist /app/dist

# Expose the web & API server port
EXPOSE 3000

ENV RUST_LOG=info
ENV STATIC_DIR=/app/dist

# Run the server
CMD ["/app/openscad-studio-server"]
