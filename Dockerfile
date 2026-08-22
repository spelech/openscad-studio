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

# Install OpenSCAD dependencies, headless rendering libraries, fonts, and helper tools
RUN apt-get update && apt-get install -y \
    openscad \
    curl \
    ca-certificates \
    libgl1-mesa-glx \
    libegl1 \
    libfontconfig1 \
    libharfbuzz0b \
    libgomp1 \
    fonts-dejavu-core \
    tar \
    && rm -rf /var/lib/apt/lists/*

# Install modern OpenSCAD snapshot with Manifold (--backend=manifold) support
ARG OPENSCAD_VERSION=2026.03.16
RUN curl -fSL -o /tmp/openscad.AppImage "https://files.openscad.org/snapshots/OpenSCAD-${OPENSCAD_VERSION}-x86_64.AppImage" && \
    chmod +x /tmp/openscad.AppImage && \
    mkdir -p /opt && cd /opt && /tmp/openscad.AppImage --appimage-extract > /dev/null && \
    mv squashfs-root openscad && \
    rm /tmp/openscad.AppImage && \
    ln -sf /opt/openscad/AppRun /usr/local/bin/openscad

# Install bundled BOSL2 library for modern attachments, fillets, chamfers, and threads
ARG BOSL2_VERSION=master
RUN mkdir -p /opt/openscad/libraries && \
    curl -fSL -o /tmp/BOSL2.tar.gz "https://github.com/BelfrySCAD/BOSL2/archive/refs/heads/${BOSL2_VERSION}.tar.gz" && \
    tar -xzf /tmp/BOSL2.tar.gz -C /opt/openscad/libraries && \
    mv /opt/openscad/libraries/BOSL2-${BOSL2_VERSION} /opt/openscad/libraries/BOSL2 && \
    rm /tmp/BOSL2.tar.gz

WORKDIR /app

# Copy compiled Rust server binary
COPY --from=server-builder /app/apps/server/target/release/openscad-studio-server /app/openscad-studio-server

# Copy built frontend assets
COPY --from=ui-builder /app/apps/ui/dist /app/dist

# Set up persistent workspace mount
RUN mkdir -p /workspace
VOLUME ["/workspace"]

# Expose the web & API server port
EXPOSE 3000

ENV RUST_LOG=info
ENV STATIC_DIR=/app/dist
ENV OPENSCADPATH=/opt/openscad/libraries
ENV PORT=3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:3000/api/health || exit 1

# Run the server
CMD ["/app/openscad-studio-server"]
