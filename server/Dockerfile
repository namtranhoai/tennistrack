FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY db ./db
# Fonts + logo for the link-preview pictures (src/ogImage.ts)
COPY assets ./assets
RUN mkdir -p /data/uploads/avatars && chown -R node:node /data
USER node
CMD ["node", "dist/index.js"]
