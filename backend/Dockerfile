FROM node:20-alpine
WORKDIR /app
RUN apk add --no-cache openssl libc6-compat ca-certificates
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/ ./
RUN DATABASE_URL="postgresql://postgres:postgres@localhost:5432/postgres" npx prisma generate
ENV NODE_ENV=production
ENV UPLOAD_DIR=/data/apks
EXPOSE 4000
CMD ["sh", "-c", "if [ -z \"$DATABASE_URL\" ]; then echo 'DATABASE_URL is required'; exit 1; fi; if [ \"${#JWT_SECRET}\" -lt 32 ]; then echo 'JWT_SECRET must be at least 32 characters'; exit 1; fi; npx prisma db push && exec npm start"]
