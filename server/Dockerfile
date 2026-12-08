# syntax=docker/dockerfile:1

FROM node:22.22.3-alpine AS base
WORKDIR /app
RUN apk add --no-cache curl tini

# 构建阶段必须装 devDependencies（@nestjs/cli 等），NODE_ENV=production 只在运行阶段设
FROM base AS deps
COPY package.json package-lock.json* ./
RUN npm ci --legacy-peer-deps

FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --legacy-peer-deps && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
