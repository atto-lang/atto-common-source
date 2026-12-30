#![cfg(feature = "s3-sdk")]
//! Live integration test: explicit opt-in, disposable loopback MinIO only.
use atto_durable_checkpoint_poc::{
    digest, remote::{RemoteChunks, RemoteError, Request},
    remote_manifest::{publish, ManifestTransport},
    s3::{ConditionalTransport, Create, S3Chunks},
    s3_sdk::SdkTransport,
};
use aws_sdk_s3::{Client, config::{BehaviorVersion, Credentials, Region, retry::RetryConfig}, primitives::ByteStream};
use std::{sync::atomic::AtomicBool, time::{Duration, Instant}};

fn request(c: &AtomicBool) -> Request<'_> {
    Request { deadline: Instant::now() + Duration::from_secs(30), cancelled: c }
}

#[tokio::test]
#[ignore = "requires isolated loopback MinIO service; invoked explicitly in CI"]
async fn minio_signed_conditional_roundtrip() {
    let endpoint = std::env::var("ATTO_MINIO_ENDPOINT").expect("local endpoint required");
    assert_eq!(endpoint, "http://127.0.0.1:19000", "refuse non-test endpoints");
    let config = aws_sdk_s3::Config::builder()
        .behavior_version(BehaviorVersion::latest())
        .region(Region::new("us-east-1"))
        .credentials_provider(Credentials::new("atto-local-test", "atto-local-test-only-password", None, None, "local-test"))
        .endpoint_url(endpoint)
        .force_path_style(true)
        .retry_config(RetryConfig::standard().with_max_attempts(1))
        .build();
    let client = Client::from_conf(config);
    let bucket = "atto-checkpoint-ci";
    client.create_bucket().bucket(bucket).send().await.expect("create disposable bucket");
    let adapter = S3Chunks { transport: SdkTransport::new(client.clone(), bucket) };
    let c = AtomicBool::new(false);
    let bytes = b"portable actor state";
    let id = digest(bytes);
    let key = format!("chunks/{id}");
    assert_eq!(adapter.put(bytes, request(&c)).await.unwrap(), id);
    assert!(matches!(adapter.transport.create(&key, b"different", request(&c)).await.unwrap(), Create::Exists));
    assert_eq!(adapter.put(bytes, request(&c)).await.unwrap(), id);
    assert_eq!(adapter.get(&id, bytes.len(), request(&c)).await.unwrap(), bytes);
    assert_eq!(adapter.get(&id, bytes.len()-1, request(&c)).await, Err(RemoteError::Integrity));
    assert_eq!(adapter.get(&digest(b"absent"), 1024, request(&c)).await, Err(RemoteError::NotFound));
    // Mutable head CAS: a distinct publication identity prevents repeating bytes.
    let head = "heads/actor-one";
    let req = request(&c);
    assert_eq!(ManifestTransport::read(&adapter.transport, head, 1024, request(&c)).await.unwrap(), None);
    let v1 = publish(&adapter.transport, head, None, b"publication-one", &req).await.unwrap();
    let v2 = publish(&adapter.transport, head, Some(&v1), b"publication-two", &req).await.unwrap();
    assert_ne!(v1, v2);
    assert_eq!(publish(&adapter.transport, head, Some(&v1), b"stale-publication", &req).await, Err(RemoteError::Conflict));
    let h = ManifestTransport::read(&adapter.transport, head, 1024, request(&c)).await.unwrap().unwrap();
    assert_eq!(h.version, v2);
    assert_eq!(h.bytes, b"publication-two");
    // Fault injection through a separate test-only privileged client: wrong bytes
    // must never be accepted under a valid content-addressed key.
    client.put_object().bucket(bucket).key(&key)
        .body(ByteStream::from_static(b"corrupt")).send().await.unwrap();
    assert_eq!(adapter.get(&id, 1024, request(&c)).await, Err(RemoteError::Integrity));
    assert_eq!(adapter.put(bytes, request(&c)).await, Err(RemoteError::Integrity));
}
