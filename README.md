# LIS Laboratorio Clínico

Flujo: registrada > muestra tomada > en proceso > por validar > validada > entregada.

## 1. Supabase
1. Crea un proyecto y ejecuta `schema.sql` en SQL Editor.
2. En Authentication desactiva el registro público y crea los usuarios (Add user).
3. Asigna un rol a cada uno (admin, recepcion, tecnico o validador):

       insert into perfiles(id,nombre,rol)
       select id,'Jota','admin' from auth.users where email='TU_CORREO';

4. Copia la URL del proyecto y la clave anon en `config.js`.

## 2. GitHub (dentro de la carpeta del proyecto)

    git init
    git add .
    git commit -m "LIS inicial"
    git branch -M main
    git remote add origin https://github.com/TU_USUARIO/lis.git
    git push -u origin main

## 3. Vercel
Add New > Project > importa el repositorio. Framework Preset: Other, sin comando de build. Deploy.
Cada `git push` vuelve a desplegar.

## Antes de usar datos reales
- Prueba primero con datos ficticios.
- Haz revisar los rangos de referencia por un profesional del laboratorio.
- Agrega límite de intentos y CAPTCHA al portal del paciente.
- Revisa las obligaciones de la Ley 29733 de Protección de Datos Personales.
