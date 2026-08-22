use axum::http::HeaderMap;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UserProfile {
    pub username: String,
    pub email: Option<String>,
    pub authenticated: bool,
}

/// Sanitize raw username/user-id to safe filesystem characters.
pub fn sanitize_user_id(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "default".to_string();
    }

    let sanitized: String = trimmed
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.' || c == '@' {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();

    // Prevent path traversal components
    let cleaned = sanitized
        .replace("..", "_")
        .replace('/', "_")
        .replace('\\', "_");
    let trimmed_cleaned = cleaned.trim_matches(|c| c == '.' || c == '-' || c == '_');

    if trimmed_cleaned.is_empty() {
        "default".to_string()
    } else {
        trimmed_cleaned.to_string()
    }
}

/// Extract user profile from reverse proxy / forward-auth headers (PocketID, TinyAuth, Traefik, Authelia, Caddy).
pub fn extract_user_from_headers(headers: &HeaderMap) -> UserProfile {
    let user_header_candidates = [
        "x-pocketid-user",
        "remote-user",
        "x-forwarded-user",
        "x-auth-request-preferred-username",
        "x-auth-request-user",
        "x-user-id",
        "x-user",
    ];

    let email_header_candidates = [
        "x-pocketid-email",
        "x-auth-request-email",
        "remote-email",
        "x-forwarded-email",
    ];

    let mut found_username: Option<String> = None;
    for header_name in user_header_candidates {
        if let Some(val) = headers.get(header_name) {
            if let Ok(str_val) = val.to_str() {
                let trimmed = str_val.trim();
                if !trimmed.is_empty() {
                    found_username = Some(trimmed.to_string());
                    break;
                }
            }
        }
    }

    let mut found_email: Option<String> = None;
    for header_name in email_header_candidates {
        if let Some(val) = headers.get(header_name) {
            if let Ok(str_val) = val.to_str() {
                let trimmed = str_val.trim();
                if !trimmed.is_empty() {
                    found_email = Some(trimmed.to_string());
                    break;
                }
            }
        }
    }

    // If username is not explicitly found but email is, derive username from email prefix
    if found_username.is_none() {
        if let Some(ref email) = found_email {
            let prefix = email.split('@').next().unwrap_or(email);
            found_username = Some(prefix.to_string());
        }
    }

    match found_username {
        Some(user) => UserProfile {
            username: sanitize_user_id(&user),
            email: found_email,
            authenticated: true,
        },
        None => UserProfile {
            username: "default".to_string(),
            email: None,
            authenticated: false,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn test_sanitize_user_id() {
        assert_eq!(sanitize_user_id("Steve"), "steve");
        assert_eq!(sanitize_user_id("steve@example.com"), "steve@example.com");
        assert_eq!(sanitize_user_id("../../admin"), "admin");
        assert_eq!(sanitize_user_id("user/with\\slashes"), "user_with_slashes");
        assert_eq!(sanitize_user_id(""), "default");
        assert_eq!(sanitize_user_id("   "), "default");
        assert_eq!(sanitize_user_id(".."), "default");
    }

    #[test]
    fn test_extract_pocketid_headers() {
        let mut headers = HeaderMap::new();
        headers.insert("x-pocketid-user", HeaderValue::from_static("maker_bob"));
        headers.insert("x-pocketid-email", HeaderValue::from_static("bob@example.com"));

        let user = extract_user_from_headers(&headers);
        assert_eq!(user.username, "maker_bob");
        assert_eq!(user.email, Some("bob@example.com".to_string()));
        assert!(user.authenticated);
    }

    #[test]
    fn test_extract_remote_user_header() {
        let mut headers = HeaderMap::new();
        headers.insert("remote-user", HeaderValue::from_static("alice"));

        let user = extract_user_from_headers(&headers);
        assert_eq!(user.username, "alice");
        assert_eq!(user.email, None);
        assert!(user.authenticated);
    }

    #[test]
    fn test_extract_fallback_default() {
        let headers = HeaderMap::new();
        let user = extract_user_from_headers(&headers);
        assert_eq!(user.username, "default");
        assert_eq!(user.email, None);
        assert!(!user.authenticated);
    }
}
