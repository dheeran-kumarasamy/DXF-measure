FROM python:3.12-slim AS backend

WORKDIR /app/backend
COPY backend/requirements.txt ./requirements.txt
COPY backend/requirements-platform.txt ./requirements-platform.txt
RUN pip install --no-cache-dir -r requirements.txt -r requirements-platform.txt
# Pre-warm Matplotlib font cache during build so container startup doesn't stall
RUN python -c "import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot" || true

FROM node:20-slim AS frontend-build
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run typecheck:contract && npx vite build

FROM backend AS final
WORKDIR /app
COPY --from=frontend-build /app/frontend/dist ./frontend/dist
COPY backend/ ./backend/
COPY profiles/ ./profiles/
COPY platform-backend/migrations/ ./platform-backend/migrations/

ENV PYTHONUNBUFFERED=1
ENV PYTHONPATH=/app/backend
ENV PROFILES_DIR=/app/profiles
ENV MIGRATIONS_DIR=/app/platform-backend/migrations
ENV UPLOAD_ROOT=/app/uploads
ENV SCRAPER_DATA_DIR=/app/data/raw
EXPOSE 8000
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}"]
