# EdenWorld Portal Fullstack

Готовый сайт для EdenWorld: frontend + backend.

## Что есть

- Главная страница в стиле портала EdenWorld.
- Регистрация и вход.
- Общий чат EdenWorld. Писать могут только зарегистрированные пользователи.
- Добавление игроков в друзья через заявки.
- Личные сообщения между людьми. Диалог открывается только после принятия заявки в друзья.
- Профили игроков.
- Настройки профиля, e-mail, Minecraft-ника, аватара и пароля.
- Backend на Node.js + Express.
- Хранение в JSON-файле локально или в PostgreSQL через `DATABASE_URL`.

## Локальный запуск

```bash
npm install
npm start
```

Открой:

```text
http://localhost:3000
```

Для разработки можно использовать:

```bash
npm run dev
```

## Переменные окружения

Создай файл `.env` по примеру `.env.example`:

```env
PORT=3000
JWT_SECRET=very_long_random_secret
DATABASE_URL=postgresql://user:password@host/dbname?sslmode=require
```

`DATABASE_URL` необязателен для локального теста. Если его нет, данные сохраняются в `data/db.json`.

Для бесплатного хостинга лучше использовать PostgreSQL, например Neon, потому что бесплатные web-сервисы могут перезапускаться, а локальные файлы на сервере могут пропасть.

## Деплой на Render + Neon

1. Создай аккаунт на GitHub.
2. Создай новый репозиторий и загрузи туда все файлы проекта.
3. Создай бесплатную PostgreSQL-базу в Neon.
4. Скопируй `DATABASE_URL` из Neon.
5. В Render нажми `New` → `Web Service`.
6. Подключи GitHub-репозиторий.
7. Укажи:

```text
Build Command: npm install
Start Command: npm start
```

8. В Environment Variables добавь:

```text
NODE_VERSION=20
JWT_SECRET=любая_длинная_случайная_строка
DATABASE_URL=строка_подключения_из_Neon
```

9. Нажми Deploy.

После деплоя Render выдаст ссылку вида:

```text
https://your-project-name.onrender.com
```

## Важные файлы

```text
server.js                 Backend/API
src/store.js              Хранилище JSON/PostgreSQL
public/index.html         Главная
public/chat.html          Общий чат EdenWorld
public/friends.html       Друзья и заявки
public/messenger.html     Личные сообщения
public/profile.html       Профиль игрока
public/settings.html      Настройки
public/assets/js/app.js   Frontend-логика
public/assets/css/styles.css Дизайн
```

## API кратко

- `POST /api/auth/register` — регистрация.
- `POST /api/auth/login` — вход.
- `GET /api/bootstrap` — данные текущего пользователя.
- `GET /api/chat/global` — получить общий чат.
- `POST /api/chat/global` — отправить сообщение в общий чат.
- `GET /api/friends` — друзья и заявки.
- `POST /api/friends/request` — отправить заявку.
- `POST /api/friends/accept` — принять заявку.
- `POST /api/friends/decline` — отклонить/отменить заявку.
- `GET /api/dm/:userId` — личные сообщения с другом.
- `POST /api/dm/:userId` — отправить личное сообщение другу.
