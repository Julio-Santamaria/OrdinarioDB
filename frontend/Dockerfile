# Imagen del frontend RutaMaya: Nginx sirve los archivos estáticos
# y hace de proxy inverso de /api hacia el contenedor de la API.
FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY public/ /usr/share/nginx/html/

EXPOSE 80
