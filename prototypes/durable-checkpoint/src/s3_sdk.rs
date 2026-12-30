//! Host-only authenticated S3 transport built on the AWS Rust SDK.
//! Callers configure the SDK endpoint, region, scoped credential provider and TLS.
//! Use one SDK attempt per request so application-level retry budgets are authoritative.
use crate::{remote::{Pending, RemoteError, Request}, s3::{ConditionalTransport, Create}};
use aws_sdk_s3::{Client, config::retry::RetryConfig, primitives::ByteStream, operation::get_object::GetObjectOutput};
use crate::remote_manifest::{Head, ManifestTransport, Version};
use std::{future::Future, time::Duration};

pub struct SdkTransport {
    client: Client,
    bucket: String,
}
impl SdkTransport {
    pub fn new(client: Client, bucket: impl Into<String>) -> Self {
        // Disable hidden SDK retries, especially after an ambiguous mutable write.
        let client = Client::from_conf(client.config().to_builder()
            .retry_config(RetryConfig::disabled()).build());
        Self { client, bucket: bucket.into() }
    }
}

/// Enforce the request deadline and poll cancellation while awaiting SDK IO.
/// Dropping an in-flight write does not imply it failed at the provider.
pub(crate) async fn guard<F: Future>(req: &Request<'_>, future: F)
    -> Result<F::Output, RemoteError>
{
    req.check()?;
    let cancellation = async {
        loop {
            req.check()?;
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        #[allow(unreachable_code)]
        Ok::<(), RemoteError>(())
    };
    tokio::select! {
        biased;
        result = cancellation => { result?; Err(RemoteError::Cancelled) }
        _ = tokio::time::sleep_until(tokio::time::Instant::from_std(req.deadline)) => Err(RemoteError::Deadline),
        result = future => Ok(result),
    }
}

fn write_error(status: Option<u16>) -> Result<Create, RemoteError> {
    match status {
        Some(412) => Ok(Create::Exists),
        Some(409 | 429) => Err(RemoteError::Retryable),
        Some(401 | 403) => Err(RemoteError::Unauthorized),
        Some(404) => Err(RemoteError::NotFound),
        Some(400 | 405 | 413) => Err(RemoteError::Integrity),
        // Timeout, dispatch failure, or 5xx may conceal a committed object.
        _ => Err(RemoteError::UnknownCommit),
    }
}
fn read_error(status: Option<u16>) -> RemoteError {
    match status {
        Some(401 | 403) => RemoteError::Unauthorized,
        Some(404) => RemoteError::NotFound,
        Some(400 | 405 | 413) => RemoteError::Integrity,
        Some(412) => RemoteError::Conflict,
        _ => RemoteError::Retryable,
    }
}

impl ConditionalTransport for SdkTransport {
    fn create<'a>(&'a self, key: &'a str, bytes: &'a [u8], req: Request<'a>)
        -> Pending<'a, Create>
    {
        Box::pin(async move {
            req.check()?;
            let request = self.client.put_object().bucket(&self.bucket).key(key)
                .if_none_match("*").body(ByteStream::from(bytes.to_vec()));
            // If an operation has entered the SDK we cannot establish noncommit
            // from cancellation/deadline alone. Return uncertainty conservatively.
            let result = guard(&req, request.send()).await
                .map_err(|_| RemoteError::UnknownCommit)?;
            match result {
                Ok(_) => Ok(Create::Created),
                Err(e) => write_error(e.raw_response().map(|r| r.status().as_u16())),
            }
        })
    }

    fn read<'a>(&'a self, key: &'a str, max: usize, req: Request<'a>)
        -> Pending<'a, Vec<u8>>
    {
        Box::pin(async move {
            let output = guard(&req, self.client.get_object().bucket(&self.bucket)
                .key(key).send()).await?
                .map_err(|e| read_error(e.raw_response().map(|r| r.status().as_u16())))?;
            read_bounded(output, max, &req).await
        })
    }
}

async fn read_bounded(output: GetObjectOutput, max: usize, req: &Request<'_>)
    -> Result<Vec<u8>, RemoteError>
{
    let declared = output.content_length();
    if let Some(n) = declared {
        if n < 0 || u64::try_from(n).map_err(|_| RemoteError::Integrity)? > max as u64 {
            return Err(RemoteError::Integrity);
        }
    }
    let mut body = output.body;
    let mut out = Vec::new();
    while let Some(chunk) = guard(req, body.next()).await? {
        let bytes = chunk.map_err(|_| RemoteError::Retryable)?;
        if bytes.len() > max.saturating_sub(out.len()) {
            return Err(RemoteError::Integrity);
        }
        out.try_reserve(bytes.len()).map_err(|_| RemoteError::Integrity)?;
        out.extend_from_slice(&bytes);
    }
    if declared.is_some_and(|n| n as u64 != out.len() as u64) {
        return Err(RemoteError::Integrity);
    }
    req.check()?;
    Ok(out)
}

// Only accept one strong quoted ETag, never header lists or wildcard matches.
fn valid_etag(tag: &str) -> bool {
    let b = tag.as_bytes();
    b.len() > 2 && b[0] == b'"' && b[b.len()-1] == b'"' &&
        b[1..b.len()-1].iter().all(|v| v.is_ascii_graphic() && *v != b'"' && *v != b',')
}

/// Mutable head operations use provider ETags solely as CAS preconditions.
/// No actor ownership, chunk reachability, or external effect fencing is implied.
impl ManifestTransport for SdkTransport {
    fn read<'a>(&'a self, key: &'a str, max: usize, req: Request<'a>)
        -> Pending<'a, Option<Head>>
    {
        Box::pin(async move {
            let result = guard(&req, self.client.get_object()
                .bucket(&self.bucket).key(key).send()).await?;
            let output = match result {
                Ok(out) => out,
                Err(e) if e.raw_response().map(|r| r.status().as_u16()) == Some(404) => return Ok(None),
                Err(e) => return Err(read_error(e.raw_response().map(|r| r.status().as_u16()))),
            };
            let tag = output.e_tag().filter(|tag| valid_etag(tag)).ok_or(RemoteError::Integrity)?;
            let version = Version(tag.to_owned());
            let bytes = read_bounded(output, max, &req).await?;
            Ok(Some(Head { version, bytes }))
        })
    }

    fn replace<'a>(&'a self, key: &'a str, expected: Option<&'a Version>,
        bytes: &'a [u8], req: Request<'a>) -> Pending<'a, Version>
    {
        Box::pin(async move {
            req.check()?;
            let request = self.client.put_object().bucket(&self.bucket).key(key)
                .body(ByteStream::from(bytes.to_vec()));
            let request = match expected {
                None => request.if_none_match("*"),
                Some(v) => {
                    if !valid_etag(&v.0) { return Err(RemoteError::Integrity); }
                    request.if_match(&v.0)
                }
            };
            let result = guard(&req, request.send()).await.map_err(|_| RemoteError::UnknownCommit)?;
            match result {
                Ok(out) => out.e_tag().filter(|tag| valid_etag(tag)).map(|tag| Version(tag.to_owned())).ok_or(RemoteError::UnknownCommit),
                Err(e) => match e.raw_response().map(|r| r.status().as_u16()) {
                    Some(409 | 412) => Err(RemoteError::Conflict),
                    Some(401 | 403) => Err(RemoteError::Unauthorized),
                    Some(404) => Err(RemoteError::NotFound),
                    Some(400 | 405 | 413) => Err(RemoteError::Integrity),
                    _ => Err(RemoteError::UnknownCommit),
                }
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    #[tokio::test]
    async fn cancellation_during_wait() {
        let cancelled = AtomicBool::new(false);
        let req = Request { deadline: std::time::Instant::now() + Duration::from_secs(2),
            cancelled: &cancelled };
        let result = tokio::join!(
            guard(&req, std::future::pending::<()>()),
            async { tokio::time::sleep(Duration::from_millis(20)).await;
                cancelled.store(true, Ordering::Release); }
        ).0;
        assert_eq!(result, Err(RemoteError::Cancelled));
    }

    #[tokio::test]
    async fn deadline_during_wait() {
        let cancelled = AtomicBool::new(false);
        let req = Request { deadline: std::time::Instant::now() + Duration::from_millis(20),
            cancelled: &cancelled };
        assert_eq!(guard(&req, std::future::pending::<()>()).await, Err(RemoteError::Deadline));
    }

    #[tokio::test]
    async fn stream_rejects_wrong_length_and_limit() {
        let cancelled = AtomicBool::new(false);
        let req = Request { deadline: std::time::Instant::now() + Duration::from_secs(2),
            cancelled: &cancelled };
        let exact = GetObjectOutput::builder().body(ByteStream::from_static(b"state"))
            .content_length(5).build();
        assert_eq!(read_bounded(exact, 5, &req).await, Ok(b"state".to_vec()));
        let truncated = GetObjectOutput::builder().body(ByteStream::from_static(b"state"))
            .content_length(6).build();
        assert_eq!(read_bounded(truncated, 6, &req).await, Err(RemoteError::Integrity));
        let undeclared = GetObjectOutput::builder().body(ByteStream::from_static(b"state")).build();
        assert_eq!(read_bounded(undeclared, 4, &req).await, Err(RemoteError::Integrity));
    }

    #[test]
    fn etag_is_single_strong_token() {
        assert!(valid_etag("\"abc-1\""));
        for bad in ["*", "", "\"\"", "W/\"abc\"", "abc", "\"a\",\"b\""] {
            assert!(!valid_etag(bad));
        }
    }

    #[test]
    fn status_classification() {
        assert!(matches!(write_error(Some(412)), Ok(Create::Exists)));
        assert!(matches!(write_error(Some(409)), Err(RemoteError::Retryable)));
        assert!(matches!(write_error(Some(503)), Err(RemoteError::UnknownCommit)));
        assert!(matches!(write_error(None), Err(RemoteError::UnknownCommit)));
        assert_eq!(read_error(Some(404)), RemoteError::NotFound);
    }
}
