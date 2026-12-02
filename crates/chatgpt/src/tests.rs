use std::sync::atomic::AtomicUsize;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::*;

#[derive(Clone, Default)]
struct MemoryStore(Arc<Mutex<HashMap<String, String>>>);

impl MemoryStore {
    fn get(&self, name: &str) -> Option<String> {
        self.0.lock().unwrap().get(name).cloned()
    }

    fn record(&self, config_id: &str) -> Option<Record> {
        serde_json::from_str(&self.get(&record_name(config_id))?).ok()
    }
}

impl SecretStore for MemoryStore {
    async fn load(&self, name: &str) -> AppResult<Option<String>> {
        Ok(self.get(name))
    }

    async fn save(&self, name: &str, value: &str) -> AppResult<()> {
        self.0.lock().unwrap().insert(name.into(), value.into());
        Ok(())
    }

    async fn delete(&self, name: &str) -> AppResult<()> {
        self.0.lock().unwrap().remove(name);
        Ok(())
    }
}

type Handler = dyn Fn(&str, &str) -> (u16, String) + Send + Sync;

/// A local HTTP server that answers each request with `handler(path, body)`
/// and counts the requests per path.
struct MockServer {
    base: String,
    hits: Arc<Mutex<HashMap<String, usize>>>,
}

impl MockServer {
    async fn start(handler: impl Fn(&str, &str) -> (u16, String) + Send + Sync + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let hits = Arc::new(Mutex::new(HashMap::new()));
        let handler: Arc<Handler> = Arc::new(handler);
        let counts = hits.clone();
        tokio::spawn(async move {
            loop {
                let (mut socket, _) = listener.accept().await.unwrap();
                let handler = handler.clone();
                let counts = counts.clone();
                tokio::spawn(async move {
                    let mut request = Vec::new();
                    let mut buffer = [0_u8; 4096];
                    let (head, body) = loop {
                        let read = socket.read(&mut buffer).await.unwrap();
                        request.extend_from_slice(&buffer[..read]);
                        let text = String::from_utf8_lossy(&request).into_owned();
                        if let Some((head, body)) = text.split_once("\r\n\r\n") {
                            let length = head
                                .lines()
                                .find_map(|line| {
                                    let (name, value) = line.split_once(':')?;
                                    name.eq_ignore_ascii_case("content-length")
                                        .then(|| value.trim().parse::<usize>().ok())?
                                })
                                .unwrap_or(0);
                            if body.len() >= length {
                                break (head.to_owned(), body.to_owned());
                            }
                        }
                    };
                    let path = head.split_whitespace().nth(1).unwrap().to_owned();
                    *counts.lock().unwrap().entry(path.clone()).or_default() += 1;
                    let (status, reply) = handler(&path, &body);
                    let response = format!(
                        "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}",
                        reply.len()
                    );
                    socket.write_all(response.as_bytes()).await.unwrap();
                });
            }
        });
        Self { base, hits }
    }

    fn hits(&self, path: &str) -> usize {
        self.hits.lock().unwrap().get(path).copied().unwrap_or(0)
    }

    fn chatgpt(&self, store: MemoryStore) -> ChatGpt<MemoryStore> {
        ChatGpt::new(
            store,
            Endpoints {
                issuer: self.base.clone(),
                api: format!("{}/v1", self.base),
            },
        )
    }
}

const TOKEN_PATH: &str = "/api/accounts/oauth/token";

fn id_token(issuer: &str, nonce: &str) -> String {
    let claims = serde_json::json!({
        "iss": issuer, "aud": "oaiapp_1", "sub": "user-1", "nonce": nonce,
        "exp": now_ms() / 1000 + 600, "email": "alex@example.com", "name": "Alex",
    });
    format!("e30.{}.", URL_SAFE_NO_PAD.encode(claims.to_string()))
}

async fn seeded(store: &MemoryStore, expires_at: i64) {
    let record = Record {
        client_id: "oaiapp_1".into(),
        subject: "user-1".into(),
        email: "alex@example.com".into(),
        access_token: Some("access-1".into()),
        refresh_token: Some("refresh-1".into()),
        expires_at,
        earliest_refresh_at: None,
        scopes: vec![oauth::PLAN_SCOPE.into()],
    };
    store
        .save(
            &record_name("cfg"),
            &serde_json::to_string(&record).unwrap(),
        )
        .await
        .unwrap();
}

fn refreshed_reply() -> (u16, String) {
    let body = r#"{"access_token":"access-2","refresh_token":"refresh-2","expires_in":3600}"#;
    (200, body.into())
}

#[tokio::test(flavor = "multi_thread")]
async fn sign_in_stores_the_tokens_and_returns_the_account() {
    let nonce = Arc::new(Mutex::new(String::new()));
    let issuer = Arc::new(Mutex::new(String::new()));
    let (seen_nonce, seen_issuer) = (nonce.clone(), issuer.clone());
    let server = MockServer::start(move |path, body| {
        assert_eq!(path, TOKEN_PATH);
        assert!(body.contains("grant_type=authorization_code"));
        let id_token = id_token(&seen_issuer.lock().unwrap(), &seen_nonce.lock().unwrap());
        let reply = serde_json::json!({
            "access_token": "access-1", "refresh_token": "refresh-1", "id_token": id_token,
            "expires_in": 3600, "scope": "openid chatgpt.tokens.use.direct",
        });
        (200, reply.to_string())
    })
    .await;
    *issuer.lock().unwrap() = server.base.clone();
    let store = MemoryStore::default();
    let chatgpt = Arc::new(server.chatgpt(store.clone()));

    let started = chatgpt
        .start_sign_in("cfg".into(), false, None)
        .await
        .unwrap();
    let query = started.url.split_once('?').unwrap().1.to_owned();
    *nonce.lock().unwrap() = oauth::query_value(&query, "nonce").unwrap();
    let finish = tokio::spawn({
        let chatgpt = chatgpt.clone();
        async move { chatgpt.finish_sign_in(started.attempt_id).await }
    });
    let redirect = oauth::query_value(&query, "redirect_uri").unwrap();
    let state = oauth::query_value(&query, "state").unwrap();
    let browser = reflect_utils::http::client_builder().build().unwrap();
    browser
        .get(format!("{redirect}?state=wrong&code=x"))
        .send()
        .await
        .unwrap();
    browser
        .get(format!(
            "{redirect}?state={state}&code=c&client_id=oaiapp_1"
        ))
        .send()
        .await
        .unwrap();

    let account = finish.await.unwrap().unwrap();
    assert_eq!(
        (account.email.as_str(), account.plan_enabled),
        ("alex@example.com", true)
    );
    let record = store.record("cfg").unwrap();
    assert_eq!(record.client_id, "oaiapp_1");
    assert_eq!(record.refresh_token.as_deref(), Some("refresh-1"));
    assert!(store.get(HOST_ID_NAME).unwrap().starts_with("urn:uuid:"));
    assert_eq!(server.hits(TOKEN_PATH), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn cancelling_ends_a_waiting_sign_in() {
    let server = MockServer::start(|_, _| (500, String::new())).await;
    let chatgpt = Arc::new(server.chatgpt(MemoryStore::default()));
    let started = chatgpt
        .start_sign_in("cfg".into(), false, None)
        .await
        .unwrap();
    let finish = tokio::spawn({
        let chatgpt = chatgpt.clone();
        let attempt_id = started.attempt_id.clone();
        async move { chatgpt.finish_sign_in(attempt_id).await }
    });
    tokio::time::sleep(Duration::from_millis(50)).await;

    chatgpt.cancel_sign_in(started.attempt_id);

    let error = finish.await.unwrap().unwrap_err();
    assert_eq!(error.message(), CANCELLED_MESSAGE);
}

#[tokio::test(flavor = "multi_thread")]
async fn concurrent_callers_share_one_refresh() {
    let refreshes = Arc::new(AtomicUsize::new(0));
    let counter = refreshes.clone();
    let server = MockServer::start(move |_, body| {
        assert!(body.contains("refresh_token=refresh-1"));
        counter.fetch_add(1, Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(100));
        refreshed_reply()
    })
    .await;
    let store = MemoryStore::default();
    seeded(&store, 0).await;
    let chatgpt = server.chatgpt(store.clone());

    let (a, b) = tokio::join!(
        chatgpt.access_token("cfg".into(), None),
        chatgpt.access_token("cfg".into(), None),
    );

    assert_eq!(a.unwrap().access_token, "access-2");
    assert_eq!(b.unwrap().access_token, "access-2");
    assert_eq!(refreshes.load(Ordering::SeqCst), 1);
    assert_eq!(
        store.record("cfg").unwrap().refresh_token.as_deref(),
        Some("refresh-2")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_rejected_token_is_refreshed_once() {
    let server = MockServer::start(|_, _| refreshed_reply()).await;
    let store = MemoryStore::default();
    seeded(&store, now_ms() + 3_600_000).await;
    let chatgpt = server.chatgpt(store);

    let fresh = chatgpt.access_token("cfg".into(), None).await.unwrap();
    assert_eq!(fresh.access_token, "access-1");
    let replaced = chatgpt
        .access_token("cfg".into(), Some("access-1".into()))
        .await
        .unwrap();
    let again = chatgpt
        .access_token("cfg".into(), Some("access-1".into()))
        .await
        .unwrap();

    assert_eq!(
        (replaced.access_token.as_str(), again.access_token.as_str()),
        ("access-2", "access-2")
    );
    assert_eq!(server.hits(TOKEN_PATH), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_terminal_refresh_error_signs_out() {
    let server =
        MockServer::start(|_, _| (400, r#"{"error":"refresh_token_reused"}"#.into())).await;
    let store = MemoryStore::default();
    seeded(&store, 0).await;
    let chatgpt = server.chatgpt(store.clone());

    let first = chatgpt.access_token("cfg".into(), None).await.unwrap_err();
    let second = chatgpt.access_token("cfg".into(), None).await.unwrap_err();

    assert!(matches!(first, AppError::Auth { .. }));
    assert!(matches!(second, AppError::Auth { .. }));
    assert_eq!(server.hits(TOKEN_PATH), 1);
    let record = store.record("cfg").unwrap();
    assert_eq!(
        (record.refresh_token, record.client_id.as_str()),
        (None, "oaiapp_1")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn models_keep_the_listed_ones() {
    let server = MockServer::start(|path, _| {
        assert_eq!(path, "/v1/models");
        let body = r#"{"models":[
            {"slug":"gpt-6.1-sol","display_name":"GPT-6.1 Sol","visibility":"list"},
            {"slug":"hidden","visibility":"hide"},
            {"slug":"gpt-6-luna","visibility":"list"}]}"#;
        (200, body.into())
    })
    .await;
    let store = MemoryStore::default();
    seeded(&store, now_ms() + 3_600_000).await;

    let models = server.chatgpt(store).models("cfg".into()).await.unwrap();

    assert_eq!(
        models,
        [
            ChatGptModel {
                id: "gpt-6.1-sol".into(),
                label: "GPT-6.1 Sol".into()
            },
            ChatGptModel {
                id: "gpt-6-luna".into(),
                label: "gpt-6-luna".into()
            },
        ]
    );
}
