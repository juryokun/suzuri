//! Notion API access. The token lives in the macOS Keychain and is never
//! returned to the web view.

use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

const VERSION: &str = "2026-12-01";

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new("shirusu", "notion-token").map_err(|e| e.to_string())
}

#[tauri::command]
pub fn has_token() -> Result<bool, String> {
    match entry()?.get_password() {
        Ok(_) => Ok(true),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn set_token(token: String) -> Result<(), String> {
    entry()?.set_password(token.trim()).map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Response {
    status: u16,
    body: Value,
    retry_after: Option<u64>,
}

#[tauri::command]
pub async fn notion_request(
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Response, String> {
    if !path.starts_with("/v1/") {
        return Err("invalid API path".into());
    }
    let token = entry()?
        .get_password()
        .map_err(|_| "Notionトークンが未設定です。設定画面で登録してください。".to_string())?;
    let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let mut request = client
        .request(method, format!("https://api.notion.com{path}"))
        .bearer_auth(token)
        .header("Notion-Version", VERSION);
    if let Some(body) = body {
        request = request.json(&body);
    }
    let response = request.send().await.map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    let retry_after = response
        .headers()
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok());
    let body = response.json().await.unwrap_or(Value::Null);
    Ok(Response { status, body, retry_after })
}
