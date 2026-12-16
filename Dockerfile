FROM node:24-slim

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/

RUN npm ci

COPY packages ./packages
COPY apps ./apps
COPY tsconfig.json* ./

RUN npm run build

ENV NODE_ENV=production
ENV PORT=5181
EXPOSE 5181

VOLUME ["/app/data"]

CMD ["npx", "tsx", "apps/server/src/index.ts"]
