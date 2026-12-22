FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
  python3 \
  ca-certificates \
  curl \
  unzip \
  && curl -fsSL https://deno.land/install.sh | DENO_INSTALL=/usr/local sh \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

EXPOSE 3000

CMD ["npm", "start"]
