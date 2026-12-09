# syntax=docker/dockerfile:1

FROM node:22.22.3-alpine AS base
WORKDIR /app
RUN apk add --no-cache curl tini

# npm 源可配（国内机器用镜像源）：docker compose build --build-arg NPM_REGISTRY=...
# 每个用到 npm 的阶段都必须重新声明 ARG，否则拿不到构建参数
ARG NPM_REGISTRY=https://registry.npmjs.org

# --ignore-scripts 是必须的：msedge-tts 2.1.1 的 preinstall 是 `npx only-allow pnpm`，
# 在 npm 下既会临时联网下载 only-allow，又会以「请用 pnpm」退出码 1，导致镜像构建不可复现。
# 本仓库依赖全是纯 JS（无 native 编译产物），跳过 install 脚本不影响产物；新增依赖若需要
# 编译脚本，必须改成显式安装并在此处单独说明，不要直接删掉这个参数。
# 构建阶段必须装 devDependencies（@nestjs/cli 等），NODE_ENV=production 只在运行阶段设
FROM base AS deps
ARG NPM_REGISTRY
COPY package.json package-lock.json* ./
RUN npm ci --legacy-peer-deps --ignore-scripts --registry="${NPM_REGISTRY}"

FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build

FROM base AS runtime
ARG NPM_REGISTRY
ENV NODE_ENV=production
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --legacy-peer-deps --ignore-scripts --registry="${NPM_REGISTRY}" \
  && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
