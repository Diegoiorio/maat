set -u
cp Cargo.toml .adj-Cargo.toml.bak
cat > tests/zz_adj.rs <<'RSEOF'
use std::convert::Infallible;
use std::time::{Duration, Instant};
use bytes::Bytes;
use http_body_util::{BodyExt, Full, Empty};
use hyper::service::service_fn;
use hyper::{Request, Response};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

mod support;
use support::TokioIo;

async fn server(limit: usize, buf: Option<usize>, input: Vec<u8>, keep_open: bool) -> String {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    let srv = tokio::spawn(async move {
        let (s, _) = l.accept().await.unwrap();
        let mut b = hyper::server::conn::http1::Builder::new();
        b.max_header_size(limit);
        if let Some(n) = buf { b.max_buf_size(n); }
        let r = b.serve_connection(TokioIo::new(s), service_fn(|req: Request<hyper::body::Incoming>| async move {
            let _ = req.into_body().collect().await;
            Ok::<_, Infallible>(Response::new(Full::new(Bytes::from_static(b"ok"))))
        })).await;
        format!("{:?}", r)
    });
    let mut c = TcpStream::connect(addr).await.unwrap();
    c.write_all(&input).await.unwrap();
    if !keep_open { }
    let start = Instant::now();
    let mut out = Vec::new();
    let mut tmp = [0u8; 4096];
    let mut closed = false;
    while start.elapsed() < Duration::from_millis(2000) {
        match tokio::time::timeout(Duration::from_millis(2000) - start.elapsed(), c.read(&mut tmp)).await {
            Ok(Ok(0)) => { closed = true; break; }
            Ok(Ok(n)) => out.extend_from_slice(&tmp[..n]),
            _ => break,
        }
    }
    let srv_res = if closed { tokio::time::timeout(Duration::from_millis(500), srv).await.map(|r| r.unwrap()).unwrap_or("pending".into()) } else { srv.abort(); "still running (conn open)".into() };
    let txt = String::from_utf8_lossy(&out);
    let statuses: Vec<&str> = txt.lines().filter(|l| l.starts_with("HTTP/1.1")).collect();
    format!("statuses={:?} closed={} elapsed_ms={} serve_connection={}", statuses, closed, start.elapsed().as_millis(), srv_res)
}

async fn client(limit: usize, resp: &'static [u8]) -> String {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        let (mut s, _) = l.accept().await.unwrap();
        let mut tmp = [0u8; 4096];
        let _ = s.read(&mut tmp).await;
        s.write_all(resp).await.unwrap();
        tokio::time::sleep(Duration::from_secs(3)).await;
    });
    let s = TcpStream::connect(addr).await.unwrap();
    let mut b = hyper::client::conn::http1::Builder::new();
    b.max_header_size(limit);
    let (mut tx, conn) = b.handshake::<_, Empty<Bytes>>(TokioIo::new(s)).await.unwrap();
    tokio::spawn(conn);
    let req = Request::builder().uri("/").header("host", "a").body(Empty::new()).unwrap();
    match tokio::time::timeout(Duration::from_secs(2), tx.send_request(req)).await {
        Ok(Ok(r)) => format!("OK status={}", r.status()),
        Ok(Err(e)) => format!("ERR too_large={} {:?}", e.is_parse_too_large(), e),
        Err(_) => "TIMEOUT".into(),
    }
}

#[tokio::test]
async fn adj_probe() {
    let head37 = b"GET / HTTP/1.1\r\nHost: example.com\r\n\r\n".to_vec();
    assert_eq!(head37.len(), 37);
    println!("A control  limit37 head37            : {}", server(37, None, head37.clone(), true).await);
    let mut a = b"\r\n".to_vec(); a.extend_from_slice(&head37);
    println!("B CRLF+head37 limit37                : {}", server(37, None, a, true).await);
    let get47 = b"GET / HTTP/1.1\r\nHost: example.com.abcdefghi\r\n\r\n".to_vec();
    assert_eq!(get47.len(), 47);
    let post = b"POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 1\r\n\r\nx".to_vec();
    let mut p = post.clone(); p.extend_from_slice(&get47);
    println!("C POST+GET47 limit47 (no CRLF)       : {}", server(47, None, p, true).await);
    let mut p = post.clone(); p.extend_from_slice(b"\r\n"); p.extend_from_slice(&get47);
    println!("D POST+CRLF+GET47 limit47            : {}", server(47, None, p, true).await);
    let resp38: &'static [u8] = b"HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n";
    assert_eq!(resp38.len(), 38);
    println!("E client control limit38 resp38      : {}", client(38, resp38).await);
    println!("F client CRLF+resp38 limit38         : {}", client(38, b"\r\nHTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n").await);
    let flood = b"\r\n".repeat(1000);
    println!("G flood 2000B CRLF limit512 buf64K   : {}", server(512, Some(64 * 1024), flood.clone(), true).await);
    let mut h400 = b"GET / HTTP/1.1\r\nHost: a\r\nX-Pad: ".to_vec();
    while h400.len() < 398 { h400.push(b'a'); }
    h400.extend_from_slice(b"\r\n\r\n");
    let mut fh = flood.clone(); fh.extend_from_slice(&h400);
    println!("H 2000B CRLF + {}B head limit512 buf64K: {}", h400.len(), server(512, Some(64 * 1024), fh, true).await);
}
RSEOF
printf '\n[[test]]\nname = "zz_adj"\npath = "tests/zz_adj.rs"\nrequired-features = ["full"]\n' >> Cargo.toml
cargo test --features full --offline --test zz_adj -- --nocapture 2>&1 | grep -E '^(A|B|C|D|E|F|G|H) |error|test result|panicked' | head -40
cp .adj-Cargo.toml.bak Cargo.toml
rm -f tests/zz_adj.rs .adj-Cargo.toml.bak
