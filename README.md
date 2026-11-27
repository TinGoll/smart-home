# Smart Home

Локальная система управления умным домом. Доступны стартовая страница React, HTTP-проверка NestJS и обмен сообщениями через Mosquitto. Клиент, сервер и опубликованный порт брокера доступны на `127.0.0.1`.

## Локальный запуск

Для разработки используйте Node.js 24.14.1 LTS (версия в `.nvmrc`) и npm 11.11.0. Для брокера нужен Docker Compose с Docker Engine 28.0 или новее, чтобы опубликованный порт оставался доступен только локально. Все команды выполняются из корня репозитория. [Документация Docker](https://docs.docker.com/engine/network/port-publishing/)

1. Установите зависимости из общего lockfile.

   ```sh
   npm ci
   ```

2. Запустите брокер Mosquitto.

   ```sh
   docker compose up -d mosquitto
   ```

3. В первом терминале запустите сервер в режиме разработки.

   ```sh
   npm run dev:server
   ```

4. Во втором терминале запустите клиент.

   ```sh
   npm run dev:client
   ```

5. Откройте [стартовую страницу](http://127.0.0.1:5173/). На тёмном фоне появится заголовок **Smart Home**. Отдельно откройте [проверку сервера](http://127.0.0.1:3000/health). Ожидаемый ответ — HTTP 200 и `{"status":"ok"}`. Проверка показывает работоспособность HTTP-процесса и отвечает и при недоступном MQTT.

Сервер по умолчанию использует порт 3000, MQTT — 1883, Vite — 5173. Чтобы изменить порт HTTP или MQTT, скопируйте [.env.example](.env.example) в `.env` в корне и задайте `SERVER_PORT` или `MQTT_PORT` целым числом от 1 до 65535. После изменения `MQTT_PORT` снова выполните `docker compose up -d mosquitto` и перезапустите сервер. Compose и NestJS используют один и тот же порт хоста. Брокер настроен на анонимные подключения для локальной разработки.

Завершите клиент и сервер сочетанием Ctrl+C в их терминалах. Для остановки брокера выполните `docker compose down`.

## Ручная проверка MQTT

1. Запустите брокер и соберите сервер командой `npm run build --workspace @smart-home/server`. В корне репозитория выполните `node --env-file-if-exists=.env` и в открывшейся консоли Node.js введите команды.

   ```js
   const { NestFactory } = require('@nestjs/core');
   const { MqttModule } = require('./apps/server/dist/mqtt/mqtt.module');
   const { MqttService } = require('./apps/server/dist/mqtt/mqtt.service');
   const app = await NestFactory.createApplicationContext(MqttModule);
   const mqtt = app.get(MqttService);
   ```

2. После `MQTT connected` подпишитесь на тестовый топик и отправьте сообщение. В консоли появится `smart-home/check ping`.

   ```js
   const remove = mqtt.onMessage((topic, payload) => console.log(topic, payload.toString()));
   await mqtt.subscribe('smart-home/check');
   await mqtt.publish('smart-home/check', 'ping');
   ```

3. В отдельном терминале выполните `docker compose stop mosquitto`. После `MQTT disconnected` вызов `await mqtt.publish('smart-home/check', 'offline')` вернёт ошибку. Выполните `docker compose start mosquitto`. После нового `MQTT connected` вызовите `await mqtt.publish('smart-home/check', 'after-reconnect')` и убедитесь, что прежний обработчик получил `smart-home/check after-reconnect` без повторного вызова `subscribe`.
4. В консоли Node.js выполните `remove()` и `await app.close()`, затем `.exit`. Команда `docker compose logs --tail=20 mosquitto` покажет отключение клиента. Остановите брокер командой `docker compose down`.

## Проверки и сборка

| Команда | Что проверяет или создаёт |
| --- | --- |
| `npm run lint` | ESLint для исходников и конфигурации |
| `npm run typecheck` | TypeScript strict для обоих приложений и их тестов |
| `npm test` | Vitest и React Testing Library для клиента, Jest для HTTP, конфигурации и MQTT-транспорта с подменёнными сетевыми вызовами |
| `npm run build` | Статический клиент в `apps/client/dist` и JavaScript сервера в `apps/server/dist` |
| `npm run start:server` | Запускает собранный сервер |

Сборку выполняйте на машине разработки или в CI. Для проверки собранного сервера сначала остановите его dev-процесс, затем выполните `npm run build` и `npm run start:server`. Целевая платформа — Raspberry Pi 3B+ с Raspberry Pi OS Lite ARM64 и 1 ГБ RAM. Проверка на устройстве входит в [итерацию развёртывания](docs/ROADMAP.md).

## Структура

- `apps/client` — React, Vite, React Router и MUI. Слой `app` подключает тему и маршруты, страница экспортируется через `pages/home`.
- `apps/server` — NestJS с маршрутом `GET /health` и модулем `MqttModule`. Модуль экспортирует `MqttService` для публикаций без retain (QoS 0), подписок и получения исходных сообщений. `publish` и `subscribe` требуют активного соединения. Установленные подписки восстанавливает MQTT.js.
- `compose.yaml` и `infra/mosquitto` — локальный Mosquitto.
- `apps/simulator` и `packages/shared` зарезервированы в списке npm workspaces. Пакеты появятся вместе с симулятором и первыми общими контрактами.

[Дорожная карта](docs/ROADMAP.md) · [Правила разработки](AGENTS.md)
