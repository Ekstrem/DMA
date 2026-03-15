import { uid } from "./uid.js";

/**
 * Pre-filled Chat bounded context data for all 5 canvases.
 * Based on the reference project: https://github.com/Ekstrem/Chat
 */

export const demoBc = () => ({
  name: "Chat",
  purpose:
    "Управление сессиями чата поддержки между абонентами, ботами и операторами",
  classification: "core",
  role: "execution",
  inbound: [
    { _id: uid(), who: "UI абонента", what: "SubscriberRequestQuestion", format: "HTTP POST" },
    { _id: uid(), who: "Bot-сервис", what: "BotRepliedToUser", format: "Event Bus" },
    { _id: uid(), who: "UI оператора", what: "OperatorDequeueRequest", format: "HTTP POST" },
    { _id: uid(), who: "UI оператора", what: "OperatorRepliedToMessage", format: "HTTP POST" },
    { _id: uid(), who: "UI абонента", what: "SubscriberGaveFeedback", format: "HTTP POST" },
    { _id: uid(), who: "Scheduler", what: "SessionEndingByTrigger", format: "Event Bus" },
  ],
  outbound: [
    { _id: uid(), whom: "Notification-сервис", what: "ChatSessionCreated", format: "Event Bus" },
    { _id: uid(), whom: "Bot-сервис", what: "ChatSessionCreated", format: "Event Bus" },
    { _id: uid(), whom: "Analytics", what: "SessionEnded", format: "Event Bus" },
    { _id: uid(), whom: "Analytics", what: "FeedbackReceived", format: "Event Bus" },
  ],
  language: [
    { _id: uid(), term: "Абонент (Subscriber)", definition: "Клиент, задающий вопрос в чат" },
    { _id: uid(), term: "Оператор (Operator)", definition: "Сотрудник поддержки, обрабатывающий обращения" },
    { _id: uid(), term: "Dequeue", definition: "Взятие обращения оператором из очереди" },
    { _id: uid(), term: "Сессия (Session)", definition: "Один цикл общения от вопроса до закрытия" },
    { _id: uid(), term: "Feedback", definition: "Оценка абонентом качества обслуживания" },
    { _id: uid(), term: "Trigger", definition: "Автоматическое событие закрытия сессии" },
  ],
  decisions: [
    { _id: uid(), text: "Первая команда только для нового агрегата (IsNewSubscriberRequestValidator)" },
    { _id: uid(), text: "Нельзя взять обращение повторно (IsNotAlreadyDequeuedValidator)" },
    { _id: uid(), text: "Операции только на активной сессии (IsSessionActiveValidator)" },
  ],
  assumptions: [
    { _id: uid(), text: "Один абонент может иметь только одну активную сессию" },
    { _id: uid(), text: "Бот отвечает до того, как оператор возьмёт обращение" },
    { _id: uid(), text: "Закрытие сессии инициируется внешним триггером, не оператором" },
  ],
  dependencies: [
    { _id: uid(), context: "Notification", type: "ClientSuppliers" },
    { _id: uid(), context: "Bot", type: "Partners" },
    { _id: uid(), context: "Analytics", type: "PublishedLanguage" },
    { _id: uid(), context: "Scheduler", type: "ClientSuppliers" },
  ],
});

export const demoAgg = () => ({
  name: "Chat",
  createdWhen: "Абонент задаёт вопрос (SubscriberRequestQuestion)",
  endsWhen: "Сессия закрыта по триггеру (SessionEndingByTrigger)",
  description:
    "Сессия чата поддержки. Защищает целостность диалога между абонентом, ботом и оператором. Каждая сессия — отдельный экземпляр агрегата.",
  valueObjects: [
    { _id: uid(), name: "ChatRoot", props: "UserId (Guid), SessionId (int)", isRoot: "Да" },
    { _id: uid(), name: "ChatMessage", props: "Type, Text, Platform, Application, ContentId", isRoot: "Нет" },
    { _id: uid(), name: "ChatActor", props: "Login, Type (Client/Bot/Operator)", isRoot: "Нет" },
    { _id: uid(), name: "ChatFeedback", props: "Type, Value, Text", isRoot: "Нет" },
  ],
  transitions: [
    { _id: uid(), from: "New", command: "SubscriberRequestQuestion", to: "Active" },
    { _id: uid(), from: "Active", command: "BotRepliedToUser", to: "Active" },
    { _id: uid(), from: "Active", command: "OperatorDequeueRequest", to: "InProgress" },
    { _id: uid(), from: "InProgress", command: "OperatorRepliedToMessage", to: "InProgress" },
    { _id: uid(), from: "InProgress", command: "SubscriberGaveFeedback", to: "InProgress" },
    { _id: uid(), from: "InProgress", command: "SessionEndingByTrigger", to: "Closed" },
  ],
  invariants: [
    { _id: uid(), text: "IsNewSubscriberRequestValidator: первая команда только для нового агрегата" },
    { _id: uid(), text: "IsNotAlreadyDequeuedValidator: нельзя взять обращение повторно" },
    { _id: uid(), text: "IsSessionActiveValidator: операции только на активной сессии" },
  ],
  policies: [
    { _id: uid(), text: "Если оператор не отвечает 5 мин — вернуть обращение в очередь" },
    { _id: uid(), text: "Если абонент не отвечает 30 мин — триггер автозакрытия" },
  ],
  commands: [
    { _id: uid(), name: "SubscriberRequestQuestion", inputVo: "Root, Message, Actor", description: "Абонент задал вопрос" },
    { _id: uid(), name: "BotRepliedToUser", inputVo: "Message, Actor", description: "Бот ответил" },
    { _id: uid(), name: "OperatorDequeueRequest", inputVo: "Actor", description: "Оператор взял обращение" },
    { _id: uid(), name: "OperatorRepliedToMessage", inputVo: "Message, Actor", description: "Оператор ответил" },
    { _id: uid(), name: "SubscriberGaveFeedback", inputVo: "Feedback", description: "Абонент оценил работу" },
    { _id: uid(), name: "SessionEndingByTrigger", inputVo: "Message", description: "Закрытие сессии" },
  ],
  events: [
    { _id: uid(), name: "ChatSessionCreated", changedVo: "Root, Message, Actor", when: "После SubscriberRequestQuestion" },
    { _id: uid(), name: "BotReplied", changedVo: "Message, Actor", when: "После BotRepliedToUser" },
    { _id: uid(), name: "RequestDequeued", changedVo: "Actor", when: "После OperatorDequeueRequest" },
    { _id: uid(), name: "OperatorReplied", changedVo: "Message, Actor", when: "После OperatorRepliedToMessage" },
    { _id: uid(), name: "FeedbackReceived", changedVo: "Feedback", when: "После SubscriberGaveFeedback" },
    { _id: uid(), name: "SessionEnded", changedVo: "Message", when: "После SessionEndingByTrigger" },
  ],
  tps: "40–3000+ tps",
  concurrency: "Высокая при пиковых нагрузках",
  onePerClient: "Да",
  eventsPerLife: "3–30",
  lifetime: "Минуты–часы",
  snapshots: "Нет (короткий lifecycle)",
});

export const demoCmd = () => ({
  contextName: "Chat",
  version: "1",
  endpoints: [
    { _id: uid(), method: "POST", uri: "/api/v1/chat", command: "SubscriberRequestQuestion", requestDto: "SubscriberRequestQuestionRequest", state: "New" },
    { _id: uid(), method: "POST", uri: "/api/v1/chat/{id}/dequeue", command: "OperatorDequeueRequest", requestDto: "OperatorDequeueRequest", state: "Active" },
    { _id: uid(), method: "POST", uri: "/api/v1/chat/{id}/reply", command: "OperatorRepliedToMessage", requestDto: "OperatorReplyRequest", state: "InProgress" },
    { _id: uid(), method: "POST", uri: "/api/v1/chat/{id}/feedback", command: "SubscriberGaveFeedback", requestDto: "FeedbackRequest", state: "InProgress" },
  ],
  busEvents: [
    { _id: uid(), event: "BotResponseGenerated", command: "BotRepliedToUser", source: "Bot-сервис" },
    { _id: uid(), event: "SessionTimeoutTriggered", command: "SessionEndingByTrigger", source: "Scheduler" },
  ],
  requestDtos: [
    { _id: uid(), name: "SubscriberRequestQuestionRequest", fields: '{\n  "userId": "Guid",\n  "text": "string",\n  "platform": "string",\n  "application": "string"\n}', voCorrelation: "Root.UserId, Message.Text, Message.Platform, Message.Application" },
    { _id: uid(), name: "OperatorDequeueRequest", fields: '{\n  "operatorLogin": "string"\n}', voCorrelation: "Actor.Login" },
    { _id: uid(), name: "OperatorReplyRequest", fields: '{\n  "text": "string",\n  "contentId": "string?"\n}', voCorrelation: "Message.Text, Message.ContentId" },
    { _id: uid(), name: "FeedbackRequest", fields: '{\n  "type": "string",\n  "value": "int",\n  "text": "string?"\n}', voCorrelation: "Feedback.Type, Feedback.Value, Feedback.Text" },
  ],
  responseDto:
    '{\n  "aggregateId": "Guid",\n  "version": "long",\n  "result": "Success | Exception | WithWarnings",\n  "reasons": "string[] | null"\n}',
});

export const demoMv = () => ({
  contextName: "Chat",
  views: [
    {
      _id: uid(),
      tableName: "chat_sessions",
      type: "Основная",
      queryApi: "GET /api/v1/chat/{id}",
      readModelClass: "ChatSessionReadModel",
      columns: [
        { _id: uid(), column: "id", dbType: "uuid", source: "ChatSessionCreated.AggregateId", queryDto: "id" },
        { _id: uid(), column: "user_id", dbType: "uuid", source: "ChatSessionCreated.Root.UserId", queryDto: "userId" },
        { _id: uid(), column: "session_id", dbType: "int", source: "ChatSessionCreated.Root.SessionId", queryDto: "sessionId" },
        { _id: uid(), column: "status", dbType: "varchar(20)", source: "Вычисляется из переходов", queryDto: "status" },
        { _id: uid(), column: "subscriber_login", dbType: "varchar(100)", source: "ChatSessionCreated.Actor.Login", queryDto: "subscriberLogin" },
        { _id: uid(), column: "operator_login", dbType: "varchar(100)", source: "RequestDequeued.Actor.Login", queryDto: "operatorLogin" },
        { _id: uid(), column: "created_at", dbType: "timestamptz", source: "ChatSessionCreated.Timestamp", queryDto: "createdAt" },
      ],
      projections: [
        { _id: uid(), event: "ChatSessionCreated", action: "INSERT", affected: "id, user_id, session_id, status='Active', subscriber_login, created_at" },
        { _id: uid(), event: "RequestDequeued", action: "UPDATE", affected: "operator_login, status='InProgress'" },
        { _id: uid(), event: "SessionEnded", action: "UPDATE", affected: "status='Closed'" },
      ],
      indexes: [
        { _id: uid(), text: "PK: id" },
        { _id: uid(), text: "IX_chat_sessions_user_id: user_id" },
        { _id: uid(), text: "IX_chat_sessions_status: status WHERE status != 'Closed'" },
      ],
    },
    {
      _id: uid(),
      tableName: "chat_queue",
      type: "Убывающая",
      queryApi: "GET /api/v1/chat/queue",
      readModelClass: "ChatQueueReadModel",
      columns: [
        { _id: uid(), column: "id", dbType: "uuid", source: "ChatSessionCreated.AggregateId", queryDto: "id" },
        { _id: uid(), column: "subscriber_login", dbType: "varchar(100)", source: "ChatSessionCreated.Actor.Login", queryDto: "subscriberLogin" },
        { _id: uid(), column: "question_preview", dbType: "varchar(500)", source: "ChatSessionCreated.Message.Text[:500]", queryDto: "questionPreview" },
        { _id: uid(), column: "platform", dbType: "varchar(50)", source: "ChatSessionCreated.Message.Platform", queryDto: "platform" },
        { _id: uid(), column: "created_at", dbType: "timestamptz", source: "ChatSessionCreated.Timestamp", queryDto: "createdAt" },
      ],
      projections: [
        { _id: uid(), event: "ChatSessionCreated", action: "INSERT", affected: "id, subscriber_login, question_preview, platform, created_at" },
        { _id: uid(), event: "RequestDequeued", action: "DELETE", affected: "(запись удаляется — обращение взято оператором)" },
      ],
      indexes: [
        { _id: uid(), text: "PK: id" },
        { _id: uid(), text: "IX_chat_queue_created_at: created_at ASC (FIFO очередь)" },
      ],
    },
    {
      _id: uid(),
      tableName: "chat_messages",
      type: "Append-only",
      queryApi: "GET /api/v1/chat/{id}/messages",
      readModelClass: "ChatMessageReadModel",
      columns: [
        { _id: uid(), column: "id", dbType: "bigserial", source: "Auto-increment", queryDto: "id" },
        { _id: uid(), column: "session_id", dbType: "uuid", source: "Event.AggregateId", queryDto: "sessionId" },
        { _id: uid(), column: "actor_login", dbType: "varchar(100)", source: "Event.Actor.Login", queryDto: "actorLogin" },
        { _id: uid(), column: "actor_type", dbType: "varchar(20)", source: "Event.Actor.Type", queryDto: "actorType" },
        { _id: uid(), column: "text", dbType: "text", source: "Event.Message.Text", queryDto: "text" },
        { _id: uid(), column: "created_at", dbType: "timestamptz", source: "Event.Timestamp", queryDto: "createdAt" },
      ],
      projections: [
        { _id: uid(), event: "ChatSessionCreated", action: "INSERT", affected: "Первое сообщение абонента" },
        { _id: uid(), event: "BotReplied", action: "INSERT", affected: "Ответ бота" },
        { _id: uid(), event: "OperatorReplied", action: "INSERT", affected: "Ответ оператора" },
      ],
      indexes: [
        { _id: uid(), text: "PK: id" },
        { _id: uid(), text: "IX_chat_messages_session_id: session_id, created_at ASC" },
      ],
    },
  ],
});

export const demoQuery = () => ({
  contextName: "Chat",
  version: "1",
  endpoints: [
    { _id: uid(), method: "GET", uri: "/api/v1/chat/{id}", description: "Детали сессии", responseDto: "ChatDetailResponse", mvSource: "chat_sessions" },
    { _id: uid(), method: "GET", uri: "/api/v1/chat/queue", description: "Очередь необработанных обращений", responseDto: "ChatQueueListResponse", mvSource: "chat_queue" },
    { _id: uid(), method: "GET", uri: "/api/v1/chat/{id}/messages", description: "История сообщений сессии", responseDto: "ChatMessagesResponse", mvSource: "chat_messages" },
    { _id: uid(), method: "GET", uri: "/api/v1/chat?userId={userId}", description: "Сессии абонента", responseDto: "ChatSessionListResponse", mvSource: "chat_sessions" },
  ],
  responseDtos: [
    { _id: uid(), name: "ChatDetailResponse", fields: '"id": Guid ← chat_sessions.id\n"userId": Guid ← chat_sessions.user_id\n"sessionId": int ← chat_sessions.session_id\n"status": string ← chat_sessions.status\n"subscriberLogin": string ← chat_sessions.subscriber_login\n"operatorLogin": string? ← chat_sessions.operator_login\n"createdAt": DateTime ← chat_sessions.created_at' },
    { _id: uid(), name: "ChatQueueListResponse", fields: '"items": ChatQueueItem[] ← chat_queue.*\n"total": int ← COUNT(*)' },
    { _id: uid(), name: "ChatMessagesResponse", fields: '"sessionId": Guid\n"messages": ChatMessageItem[] ← chat_messages WHERE session_id = @id' },
  ],
  consumers: [
    { _id: uid(), consumer: "UI абонента", endpoints: "/chat/{id}, /chat/{id}/messages", purpose: "Просмотр своей сессии и истории" },
    { _id: uid(), consumer: "UI оператора", endpoints: "/chat/queue, /chat/{id}, /chat/{id}/messages", purpose: "Очередь, работа с сессией, переписка" },
    { _id: uid(), consumer: "Дашборд аналитики", endpoints: "/chat?userId={userId}", purpose: "Мониторинг активных сессий" },
  ],
});
