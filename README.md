# Smart Home

Локальная система управления умным домом. Панель «Мой дом» показывает устройства, управляет лампой и розеткой и отображает температуру. Клиент получает данные через REST и WebSocket, а сервер обменивается сообщениями с отдельным симулятором Zigbee2MQTT через Mosquitto. Клиент, сервер и опубликованный порт брокера доступны на `127.0.0.1`.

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

5. В третьем терминале запустите симулятор.

   ```sh
   npm run dev:simulator
   ```

6. Откройте [панель «Мой дом»](http://127.0.0.1:5173/). Дождитесь трёх карточек и надписи «Устройств в сети 3 из 3». Отдельно откройте [проверку сервера](http://127.0.0.1:3000/health). Ожидаемый ответ — HTTP 200 и `{"status":"ok"}`. Проверка показывает работоспособность HTTP-процесса и отвечает и при недоступном MQTT.

Сервер по умолчанию использует порт 3000, MQTT — 1883, Vite — 5173. Чтобы изменить порт HTTP или MQTT, скопируйте [.env.example](.env.example) в `.env` в корне и задайте `SERVER_PORT` или `MQTT_PORT` целым числом от 1 до 65535. После изменения `MQTT_PORT` снова выполните `docker compose up -d mosquitto` и перезапустите сервер и симулятор, если они запущены. Compose, NestJS и симулятор используют один и тот же порт хоста. Брокер настроен на анонимные подключения для локальной разработки.

Завершите симулятор, клиент и сервер сочетанием Ctrl+C в их терминалах. Для остановки брокера выполните `docker compose down`.

### Ручная проверка панели

1. На панели должны быть карточки `sim_lamp`, `sim_plug` и `sim_temperature`. При первом запуске лампа и розетка выключены, датчик показывает **22,5 °C**.
2. Включите и выключите лампу с панели. В Network проверьте `202` на POST команды и кадры `/devices/events`. Событие с `pendingCommand` блокирует переключатель, а отчёт с новым `reportedState.state` обновляет его положение. Симулятор отвечает быстро, поэтому ожидание проще заметить в кадрах WebSocket. Так же можно проверить розетку.
3. Чтобы увидеть ошибку отправки, временно заблокируйте запросы по шаблону `*/devices/*/commands` в DevTools. Нажмите переключатель и убедитесь, что карточка сообщает об ошибке приёма команды и сохраняет показанное состояние. Снимите блокировку и повторите команду.
4. Остановите и запустите симулятор. Карточки должны показать «Не в сети» и заблокировать управление, а после запуска снова показать «В сети». Затем перезапустите только NestJS при открытой панели. Во время переподключения панель помечает показания как последние полученные данные, а после нового снимка включает управление автоматически.
5. Откройте мобильный режим с шириной 390 пикселей. Карточки должны расположиться в одну колонку без горизонтальной прокрутки.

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

## Симулятор Zigbee2MQTT

Симулятор запускается отдельным процессом и обращается к Mosquitto на `127.0.0.1`. Если уже работает Zigbee2MQTT с префиксом `zigbee2mqtt`, используйте для симулятора отдельный локальный брокер.

| Устройство | Топик состояния | Начальное значение | Поддерживаемые команды |
| --- | --- | --- | --- |
| Лампа | `zigbee2mqtt/sim_lamp` | `{"state":"OFF"}` | `ON`, `OFF` |
| Розетка | `zigbee2mqtt/sim_plug` | `{"state":"OFF"}` | `ON`, `OFF` |
| Датчик температуры | `zigbee2mqtt/sim_temperature` | `{"temperature":22.5}` | Только чтение из отчётов |

Список `zigbee2mqtt/bridge/devices` содержит постоянные IEEE-адреса и `definition.exposes` с доступом к свойствам. Брокер хранит последнее состояние моста, список, состояния устройств и их `/availability`. Датчик повторяет отчёт каждые 30 секунд. Симулятор хранит изменения в памяти до завершения процесса и публикует их заново после переподключения к брокеру. [Топики Zigbee2MQTT](https://www.zigbee2mqtt.io/guide/usage/mqtt_topics_and_messages.html) · [Exposes](https://www.zigbee2mqtt.io/guide/usage/exposes.html)

1. Выполните `docker compose up -d mosquitto` и `npm run dev:simulator`. Для запуска из сборки используйте `npm run build --workspace @smart-home/simulator` и `npm run start:simulator`.
2. В другом терминале подпишитесь на сообщения, чтобы увидеть список, состояния и доступность трёх устройств.

   ```sh
   docker compose exec mosquitto mosquitto_sub -v -t 'zigbee2mqtt/#'
   ```

3. В третьем терминале включите лампу и розетку. Проверьте отчёты `{"state":"ON"}` на топиках устройств. Повтор той же команды не меняет состояние. Для проверки выключения замените `ON` на `OFF`.

   ```sh
   echo '{"state":"ON"}' | docker compose exec -T mosquitto mosquitto_pub -t zigbee2mqtt/sim_lamp/set -s
   echo '{"state":"ON"}' | docker compose exec -T mosquitto mosquitto_pub -t zigbee2mqtt/sim_plug/set -s
   ```

4. Выполните `docker compose restart mosquitto`, оставив симулятор запущенным. После сообщения `Zigbee2MQTT simulator online` снова запустите подписчика из шага 2. Он должен получить прежние состояния. Отправьте новую команду и проверьте отчёт.
5. Остановите симулятор через Ctrl+C. Подписчик получит `{"state":"offline"}` для моста и устройств. При аварийном завершении Last Will отмечает мост как `offline`. Ориентируйтесь на состояние моста, поскольку MQTT хранит последние значения доступности устройств. Завершите работу командой `docker compose down`. [Доступность Zigbee2MQTT](https://www.zigbee2mqtt.io/guide/configuration/device-availability.html)

## REST API устройств

| Метод и путь | Результат |
| --- | --- |
| `GET /devices` | Список поддерживаемых устройств из `zigbee2mqtt/bridge/devices` |
| `GET /devices/{id}` | Устройство по IEEE-адресу, например `0x0200000000000001` |
| `POST /devices/{id}/commands` | Проверяет и принимает `{"property":"state","value":"ON"}` или команду со значением `OFF` |

Каждое устройство содержит `id`, `friendlyName`, `kind`, `model`, `capabilities`, `availability`, `reportedState` и `pendingCommand`. IEEE-адрес остаётся прежним при смене MQTT-имени. API поддерживает состояние `ON`/`OFF` и температуру. Запись разрешена, если `exposes` объявляет возможность и установить, и получить значение из отчёта. Изменения `friendlyName` поступают из каталога Zigbee2MQTT. [Exposes и права доступа](https://www.zigbee2mqtt.io/guide/usage/exposes.html#access)

`202` со статусом `accepted` означает, что команда принята. `reportedState` хранит значения из сообщений устройства. Совпадающий живой отчёт очищает `pendingCommand`. Через 10 секунд ожидание истекает, и клиент может повторить команду. Если значение уже известно из отчёта, `202` со статусом `already-reported` возвращается без новой публикации. Ошибки используют `400` для недопустимой записи, `404` для неизвестного устройства, `409` при другой ожидающей команде и `503` при недоступности моста, устройства или MQTT.

При разрыве MQTT реестр показывает известные устройства как `offline`, а наблюдения и ожидания сбрасываются. После переподключения доступность и поля `reportedState` заполняются из нового снимка и отчётов. Пустой `reportedState` означает, что значений из отчётов ещё нет. Для управления через физический Zigbee2MQTT включите публикацию доступности устройств. [Настройка доступности](https://www.zigbee2mqtt.io/guide/configuration/device-availability.html)

### Ручная проверка REST

1. Запустите `docker compose up -d mosquitto`, `npm run dev:simulator` и `npm run dev:server`. Проверьте список и исходное состояние лампы.

   ```sh
   curl http://127.0.0.1:3000/devices
   curl http://127.0.0.1:3000/devices/0x0200000000000001
   ```

2. Отправьте команду лампе и повторите `GET`. Ожидаемый ответ на POST — `202`, после отчёта симулятора `reportedState.state` станет `ON`, а `pendingCommand` — `null`. Симулятор может ответить до следующего `GET`.

   ```sh
   echo '{"property":"state","value":"ON"}' | curl -i -H 'Content-Type: application/json' --data-binary '@-' http://127.0.0.1:3000/devices/0x0200000000000001/commands
   ```

3. Повторите POST с IEEE-адресом датчика `0x0200000000000003` и проверьте `400`. Остановите симулятор через Ctrl+C и повторите POST лампе. Проверьте `503` и доступность `offline` в `GET`.

## Обновления устройств через WebSocket

Подключитесь к `/devices/events` на порту REST API. После открытия сокета запросите `GET /devices` и прочитайте `X-Devices-Revision` из заголовка ответа. Тело ответа по-прежнему содержит массив устройств. Сервер отправляет события `devices.changed` с новой `revision`, значениями `upserts` для добавленных или изменившихся устройств и `removedIds` для удалённых. Истечение `pendingCommand` также отправляется событием.

Клиент накапливает события до получения снимка и применяет последовательные ревизии новее снимка. Если связь оборвалась или образовался пропуск ревизий, он открывает сокет заново и запрашивает свежий снимок. Сокет принимает соединения с локального HTTP-источника или от локальных программ без заголовка `Origin`. Команды по-прежнему отправляются через REST. [WebSocket](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket)

### Ручная проверка WebSocket

1. Запустите Mosquitto, симулятор, сервер и `npm run dev:client`. Откройте [панель «Мой дом»](http://127.0.0.1:5173/). Она должна показать `Устройств в сети 3 из 3`. Vite проксирует REST и WebSocket на `SERVER_PORT` из корневого `.env`.
2. Откройте в инструментах разработчика вкладку Network и сообщения соединения `/devices/events`. Отправьте лампе противоположное текущее значение командами из раздела «Ручная проверка REST». Проверьте событие с новым `reportedState` и сброшенным `pendingCommand`.
3. Остановите симулятор. Страница должна показать `Устройств в сети 0 из 3` без перезагрузки. Снова запустите симулятор и проверьте прежний счётчик.
4. Остановите только NestJS, оставив вкладку и Vite открытыми. Страница покажет восстановление соединения. После запуска NestJS в Network появятся новое соединение `/devices/events` и новый `GET /devices`, а счётчик снова обновится.

## Проверки и сборка

| Команда | Что проверяет или создаёт |
| --- | --- |
| `npm run lint` | ESLint для исходников и конфигурации |
| `npm run typecheck` | TypeScript strict для приложений и их тестов |
| `npm test` | Vitest для клиента, Jest для сервера и `node:test` для симулятора |
| `npm run build` | Статический клиент в `apps/client/dist` и JavaScript в `apps/server/dist` и `apps/simulator/dist` |
| `npm run start:server` | Запускает собранный сервер |

Сборку выполняйте на машине разработки или в CI. Для проверки собранного сервера сначала остановите его dev-процесс, затем выполните `npm run build` и `npm run start:server`. Целевая платформа — Raspberry Pi 3B+ с Raspberry Pi OS Lite ARM64 и 1 ГБ RAM. Проверка на устройстве входит в [итерацию развёртывания](docs/ROADMAP.md).

## Структура

- `apps/client` — React, Vite, React Router и MUI. Слой `app` подключает тему и маршруты, панель и карточки находятся в `pages/home`, а REST и WebSocket — в `shared/api`.
- `apps/server` — NestJS с `GET /health`, REST и WebSocket в `DevicesModule` и адаптером `ZigbeeModule` поверх `MqttModule`. Команды публикуются с QoS 0 без retain.
- `compose.yaml` и `infra/mosquitto` — локальный Mosquitto.
- `apps/simulator` — отдельный TypeScript-процесс с MQTT.js и тремя устройствами Zigbee2MQTT.
- `packages/shared` содержит общие типы REST и WebSocket для устройств.

[Дорожная карта](docs/ROADMAP.md) · [Правила разработки](AGENTS.md)
