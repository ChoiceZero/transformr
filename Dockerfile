FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Install scripts only fetch desktop tooling, which the server does not need.
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build
# Engines are large: compress them once here instead of on every request.
RUN find dist -type f \( -name '*.wasm' -o -name '*.data' -o -name '*.js' -o -name '*.css' -o -name '*.svg' -o -name '*.html' -o -name '*.json' \) -exec gzip -9 -k {} +

FROM nginxinc/nginx-unprivileged:alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --start-interval=1s --start-period=10s CMD wget -q -O /dev/null http://127.0.0.1:8080/
