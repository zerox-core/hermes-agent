use futures_util::{SinkExt, StreamExt};
use std::sync::Arc;
use tauri::Emitter;
use tokio::sync::{mpsc, Mutex};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;

#[derive(Default)]
struct WsInner {
    tx: Option<mpsc::UnboundedSender<String>>,
    generation: u64,
}

#[derive(Clone, Default)]
pub struct WsBridgeState {
    inner: Arc<Mutex<WsInner>>,
}

impl WsBridgeState {
    pub async fn connect(
        &self,
        app: tauri::AppHandle,
        ws_url: String,
        ticket: String,
    ) -> Result<(), String> {
        let mut req = ws_url
            .into_client_request()
            .map_err(|e| format!("Invalid WebSocket URL: {e}"))?;
        let protocol_header = format!("hermes-gateway-v1, hermes-gateway-ticket.{ticket}");
        let header_val = HeaderValue::from_str(&protocol_header)
            .map_err(|e| format!("Invalid subprotocol header: {e}"))?;
        req.headers_mut().insert("Sec-WebSocket-Protocol", header_val);
        req.headers_mut().remove("Origin");

        let (ws_stream, _) = tokio_tungstenite::connect_async(req)
            .await
            .map_err(|e| format!("Hermes gateway WebSocket connect failed: {e}"))?;

        let (mut write, mut read) = ws_stream.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();

        let gen = {
            let mut guard = self.inner.lock().await;
            guard.generation = guard.generation.wrapping_add(1);
            guard.tx = Some(tx);
            guard.generation
        };

        tauri::async_runtime::spawn(async move {
            while let Some(msg) = rx.recv().await {
                if write.send(Message::Text(msg.into())).await.is_err() {
                    break;
                }
            }
            let _ = write.close().await;
        });

        let inner_ref = self.inner.clone();
        tauri::async_runtime::spawn(async move {
            let mut close_reason = String::from("closed");
            while let Some(item) = read.next().await {
                match item {
                    Ok(Message::Text(text)) => {
                        let _ = app.emit("hermes-ws-message", text.to_string());
                    }
                    Ok(Message::Close(frame)) => {
                        if let Some(f) = frame {
                            close_reason = format!("closed ({}): {}", f.code, f.reason);
                        }
                        break;
                    }
                    Ok(_) => {}
                    Err(e) => {
                        close_reason = format!("error: {e}");
                        break;
                    }
                }
            }

            let mut guard = inner_ref.lock().await;
            if guard.generation == gen {
                guard.tx = None;
            }
            drop(guard);
            let _ = app.emit("hermes-ws-closed", close_reason);
        });

        Ok(())
    }

    pub async fn send(&self, payload: String) -> Result<(), String> {
        let guard = self.inner.lock().await;
        let tx = guard
            .tx
            .as_ref()
            .ok_or_else(|| "Hermes gateway WebSocket is not connected".to_string())?;
        tx.send(payload)
            .map_err(|e| format!("Failed to queue WebSocket frame: {e}"))
    }

    pub async fn disconnect(&self) {
        let mut guard = self.inner.lock().await;
        guard.generation = guard.generation.wrapping_add(1);
        guard.tx = None;
    }
}
