//! X's syndication API: the public JSON behind embedded posts.

use crate::Core;
use crate::web_fetch::{USER_AGENT, classify_fetch_status};
use reflect_graph_io::x_archive_store::valid_id;
use reflect_types::{AppError, AppResult};
use reqwest::{StatusCode, Url};
use serde_json::Value;
use std::sync::OnceLock;
use std::time::Duration;

const ENDPOINT: &str = "https://cdn.syndication.twimg.com/tweet-result";
/// The endpoint answers 403 to a request without the embed widget's origin.
const EMBED_ORIGIN: &str = "https://platform.twitter.com";
const TIMEOUT: Duration = Duration::from_secs(15);
const MAX_BYTES: usize = 1024 * 1024;

// https://github.com/vercel/react-tweet/blob/react-tweet%403.3.1/packages/react-tweet/src/api/fetch-tweet.ts#L48-L66
const FEATURES: &str = "tfw_timeline_list:;\
tfw_follower_count_sunset:true;\
tfw_tweet_edit_backend:on;\
tfw_refsrc_session:on;\
tfw_fosnr_soft_interventions_enabled:on;\
tfw_show_birdwatch_pivots_enabled:on;\
tfw_show_business_verified_badge:on;\
tfw_duplicate_scribes_to_settings:on;\
tfw_use_profile_image_shape_enabled:on;\
tfw_show_blue_verified_badge:on;\
tfw_legacy_timeline_sunset:true;\
tfw_show_gov_verified_badge:on;\
tfw_show_business_affiliate_badge:on;\
tfw_tweet_edit_frontend:on";

const DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";

/// JavaScript's `Number.prototype.toString(36)` for a non-negative number below
/// 2^53, digit for digit as V8 prints it.
fn to_base36(value: f64) -> String {
    let mut integer = value.floor();
    let mut fraction = value - integer;
    let next = f64::from_bits(value.to_bits() + 1);
    let mut delta = (0.5 * (next - value)).max(f64::from_bits(1));
    let mut fraction_digits: Vec<u8> = Vec::new();
    if fraction >= delta {
        loop {
            fraction *= 36.0;
            delta *= 36.0;
            let digit = fraction as u8;
            fraction_digits.push(digit);
            fraction -= f64::from(digit);
            let round_up = fraction > 0.5 || (fraction == 0.5 && digit & 1 == 1);
            if round_up && fraction + delta > 1.0 {
                // Carry into the previous digits, dropping those that overflow.
                loop {
                    match fraction_digits.pop() {
                        None => {
                            integer += 1.0;
                            break;
                        }
                        Some(last) if last + 1 < 36 => {
                            fraction_digits.push(last + 1);
                            break;
                        }
                        Some(_) => {}
                    }
                }
                break;
            }
            if fraction < delta {
                break;
            }
        }
    }
    let mut integer_digits: Vec<u8> = Vec::new();
    loop {
        let remainder = integer % 36.0;
        integer_digits.push(remainder as u8);
        integer = (integer - remainder) / 36.0;
        if integer <= 0.0 {
            break;
        }
    }
    let mut text: String = integer_digits
        .iter()
        .rev()
        .map(|&digit| DIGITS[digit as usize] as char)
        .collect();
    if !fraction_digits.is_empty() {
        text.push('.');
        text.extend(
            fraction_digits
                .iter()
                .map(|&digit| DIGITS[digit as usize] as char),
        );
    }
    text
}

/// The `token` query parameter, which is derived from the post id.
// https://github.com/vercel/react-tweet/blob/react-tweet%403.3.1/packages/react-tweet/src/api/fetch-tweet.ts#L27-L31
fn token(post_id: &str) -> AppResult<String> {
    let id: f64 = post_id
        .parse()
        .map_err(|_| AppError::parse("invalid-post-id"))?;
    Ok(to_base36(id / 1e15 * std::f64::consts::PI)
        .chars()
        .filter(|&character| character != '0' && character != '.')
        .collect())
}

/// JavaScript's `String(value)` for a non-negative integer.
fn integer_to_string(value: f64) -> String {
    if value < 1e21 {
        value.to_string()
    } else {
        format!("{value:e}").replace('e', "e+")
    }
}

/// The generator that the signature parameters are drawn from, seeded by the post id.
struct SignatureRandom(u32);

impl SignatureRandom {
    fn new(post_id: &str) -> Self {
        let seed = post_id.bytes().fold(9u32, |seed, byte| {
            (seed ^ u32::from(byte)).wrapping_mul(9u32.pow(9))
        });
        Self(seed ^ (seed >> 9))
    }

    /// A number in `0.0..1.0`.
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut hash = self.0;
        hash = (hash ^ (hash >> 15)).wrapping_mul(hash | 1);
        hash ^= hash.wrapping_add((hash ^ (hash >> 7)).wrapping_mul(hash | 61));
        f64::from(hash ^ (hash >> 14)) / 4_294_967_296.0
    }

    fn byte(&mut self) -> f64 {
        (self.next() * 256.0).floor()
    }

    /// A number in `low..=high`, rounded to two decimals.
    fn range(&mut self, low: f64, high: f64) -> f64 {
        let value = self.byte() * (high - low) / 255.0 + low;
        (value * 100.0).round() / 100.0
    }
}

/// The extra query parameters that the endpoint requires, which are derived
/// from the post id. Without them it answers 403.
// https://github.com/vercel/react-tweet/blob/17395c7/packages/react-tweet/src/api/fetch-tweet.ts#L34-L62
fn signature(post_id: &str) -> AppResult<Vec<(String, String)>> {
    let id: f64 = post_id
        .parse()
        .map_err(|_| AppError::parse("invalid-post-id"))?;
    let mut random = SignatureRandom::new(post_id);
    let mut params: Vec<(String, String)> = Vec::new();
    let mut index = 0.0;
    // The limit is drawn again before every parameter.
    while index < random.range(4.0, 10.0) {
        index += 1.0;
        let name: String = to_base36(random.next()).chars().skip(2).take(6).collect();
        let product = integer_to_string(id * random.byte());
        let length = random.range(7.0, 15.0) as usize;
        let tail = &product[product.len().saturating_sub(length)..];
        let digits = tail.split('e').next().unwrap_or_default();
        let reversed: String = digits.chars().rev().filter(|&digit| digit != '0').collect();
        let number: f64 = if reversed.is_empty() {
            0.0
        } else {
            reversed
                .parse()
                .map_err(|_| AppError::parse("invalid-post-id"))?
        };
        let value = to_base36(number * std::f64::consts::PI).replace('.', "8");
        // A repeated name replaces the earlier value.
        params.retain(|(existing, _)| *existing != name);
        params.push((name, value));
    }
    Ok(params)
}

fn client() -> AppResult<reqwest::Client> {
    static CLIENT: OnceLock<AppResult<reqwest::Client>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reflect_utils::http::client_builder()
                .timeout(TIMEOUT)
                .redirect(reqwest::redirect::Policy::none())
                // The endpoint answers 400 to a request without a user agent.
                .user_agent(USER_AGENT)
                .build()
                .map_err(AppError::from)
        })
        .clone()
}

/// A deleted post answers `{}` and a private one answers a tombstone.
// https://github.com/vercel/react-tweet/blob/react-tweet%403.3.1/packages/react-tweet/src/api/fetch-tweet.ts#L73-L84
fn is_missing(post: &Value) -> bool {
    post.as_object().is_some_and(|object| object.is_empty())
        || post.get("__typename").and_then(Value::as_str) == Some("TweetTombstone")
}

impl Core {
    /// Command: the syndication JSON of one post, or `None` when X has no public post
    /// with this id.
    pub async fn x_syndication_fetch(&self, post_id: String) -> AppResult<Option<Value>> {
        if !valid_id(&post_id) {
            return Err(AppError::parse("invalid-post-id"));
        }
        let token = token(&post_id)?;
        let signature = signature(&post_id)?;
        let mut url = Url::parse(ENDPOINT).map_err(|error| AppError::parse(error.to_string()))?;
        url.query_pairs_mut()
            .append_pair("id", &post_id)
            .append_pair("lang", "en")
            .append_pair("features", FEATURES)
            .append_pair("token", &token)
            .extend_pairs(&signature);
        let mut response = client()?
            .get(url)
            .header("Accept", "application/json")
            .header("Origin", EMBED_ORIGIN)
            .send()
            .await?;
        if response.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if let Some(error) = classify_fetch_status(ENDPOINT, response.status()) {
            return Err(error);
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            if body.len() + chunk.len() > MAX_BYTES {
                return Err(AppError::parse("X post answer is too large"));
            }
            body.extend_from_slice(&chunk);
        }
        let post: Value =
            serde_json::from_slice(&body).map_err(|error| AppError::parse(error.to_string()))?;
        Ok(if is_missing(&post) { None } else { Some(post) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    // Expected values come from react-tweet's `getToken` run in Node.js 24.
    #[test]
    fn token_matches_javascript() {
        for (id, expected) in [
            ("1", "bhi2ay3f28n"),
            ("9", "2vdikqiurk6"),
            ("20", "6dq1a2xwd93"),
            ("1577855540407197696", "3toz99oivuy"),
            ("2101821426122596578", "53f2eictsjp"),
        ] {
            assert_eq!(token(id).unwrap(), expected);
        }
    }

    // Expected values come from react-tweet's `getSignature` run in Node.js 22.
    #[test]
    fn signature_matches_javascript() {
        for (id, expected) in [
            (
                "20",
                "04bfdv=268jflo5t1gs&cs3zr6=p84s16ahxl7f&fakayn=21k8d1xsh8oz&j1ghe1=l489jzjbkh2l&pyx60j=68a70akmheav&vntql1=2f8yq440qrk8&ze8mfk=k88uky2gg23",
            ),
            (
                "2101821426122596578",
                "9u7zp6=399i8jlto3xs&coekev=lt83b83z2a1m&dpzfov=8jp897ds11zg&iagmr6=hh5uom8eeidc&khf1zm=n6a58dkvczud&l2a1o8=4s8scq2r6afc&xk84op=4kx82u8hutjn",
            ),
            (
                "9999999999999999999",
                "iondgk=0&k19h3b=d870bf040j8e&k6wzg5=0&k7f84w=0&r5uch9=1h8pypwsqmqw&y85ice=0",
            ),
        ] {
            let mut params: Vec<String> = signature(id)
                .unwrap()
                .iter()
                .map(|(name, value)| format!("{name}={value}"))
                .collect();
            params.sort();
            assert_eq!(params.join("&"), expected);
        }
    }

    #[test]
    fn deleted_and_private_posts_are_missing() {
        assert!(is_missing(&json!({})));
        assert!(is_missing(&json!({ "__typename": "TweetTombstone" })));
        assert!(!is_missing(
            &json!({ "__typename": "Tweet", "id_str": "20" })
        ));
    }
}
