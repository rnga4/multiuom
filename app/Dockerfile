# Glibc (bukan alpine) supaya argon2 pakai prebuilt binary, tidak perlu compiler.
FROM node:22-bookworm-slim
WORKDIR /repo

COPY package.json package-lock.json ./
COPY app/package.json app/
COPY shared/package.json shared/
COPY web/package.json web/
RUN npm ci

COPY app app
COPY shared shared
COPY web web
RUN npm run build -w web

WORKDIR /repo/app
EXPOSE 8113
CMD ["npx", "tsx", "src/server.ts"]
