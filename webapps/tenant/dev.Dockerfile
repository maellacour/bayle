FROM node:24-bookworm-slim AS base

FROM base AS deps
WORKDIR /usr/app
COPY package.json .
COPY .yarnrc.yml .
COPY yarn.lock .
COPY .yarn/releases .yarn/releases
COPY types/package.json types/package.json
COPY webapps/commonui/package.json webapps/commonui/package.json
COPY webapps/tenant/package.json webapps/tenant/package.json
RUN --mount=type=cache,id=node_modules,target=/root/.yarn YARN_CACHE_FOLDER=/root/.yarn \
    yarn workspaces focus @bayle/tenant

FROM base
ENV NEXT_TELEMETRY_DISABLED=1
ARG BASE_PATH
WORKDIR /usr/app
COPY --from=deps /usr/app ./
CMD node webapps/commonui/scripts/generateruntimeenvfile.js -- --path ./webapps/tenant && \
    yarn workspace @bayle/tenant run dev -p $PORT
