FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY server server
COPY web web
RUN npm run build && chmod 0644 dist/server/*.sql

FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN chmod 0644 package*.json && npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist dist
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3410
USER node
EXPOSE 3410
HEALTHCHECK --interval=10s --timeout=6s --start-period=30s --retries=5 CMD ["node","-e","fetch('http://127.0.0.1:3410/healthz').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","dist/server/main.js"]
