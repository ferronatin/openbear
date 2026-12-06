# OpenBear: the agent plus its panel. Everything is set up in the browser on port 3000.
#   docker run -d -p 3000:3000 -v openbear:/data --name openbear ghcr.io/ferronatin/openbear

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
RUN npm ci --ignore-scripts && npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production OPENBEAR_DATA=/data PORT=3000 HOST=0.0.0.0
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/core/package.json packages/core/
COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/packages/provider-chatgpt/package.json packages/provider-chatgpt/
COPY --from=build /app/packages/provider-chatgpt/dist packages/provider-chatgpt/dist
COPY --from=build /app/packages/channel-berry/package.json packages/channel-berry/
COPY --from=build /app/packages/channel-berry/dist packages/channel-berry/dist
COPY --from=build /app/packages/create-openbear/package.json packages/create-openbear/
COPY --from=build /app/packages/create-openbear/dist packages/create-openbear/dist
COPY --from=build /app/packages/cli/package.json packages/cli/
COPY --from=build /app/packages/cli/dist packages/cli/dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "packages/cli/dist/bin.js", "serve"]
