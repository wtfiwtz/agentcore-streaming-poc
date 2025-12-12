# Multi-stage build for Fargate Node.js application
FROM node:20-alpine AS builder

WORKDIR /app

# Copy package files
COPY lambda/agent-invoker/package*.json ./

# Install dependencies
RUN npm ci --only=production

# Copy application code
COPY lambda/agent-invoker/index.ts ./
COPY lambda/agent-invoker/tsconfig.json ./

# Install TypeScript and build
RUN npm install --save-dev typescript @types/node && \
    npx tsc

# ============================================
# Production stage
# ============================================
FROM node:20-alpine

WORKDIR /app

# Copy dependencies from builder
COPY --from=builder /app/node_modules ./node_modules

# Copy compiled JavaScript
COPY --from=builder /app/dist ./dist

# Copy package.json for reference
COPY --from=builder /app/package.json ./

# Set environment variables
ENV NODE_ENV=production
ENV PORT=8080

# Expose port
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "require('http').get('http://localhost:8080/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

# Start the application
CMD ["node", "dist/index.js"]

