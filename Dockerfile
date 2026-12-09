FROM python:3.12-slim AS backend

WORKDIR /app/backend
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

FROM node:20-slim AS frontend-build
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM backend AS final
WORKDIR /app
COPY --from=frontend-build /app/frontend/dist ./frontend/dist
COPY backend/ ./backend/

# Serve React build as static files from FastAPI
RUN echo "app.mount('/', StaticFiles(directory='../frontend/dist', html=True), name='static')" >> backend/main.py

ENV PYTHONPATH=/app/backend
EXPOSE 8000
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000"]
