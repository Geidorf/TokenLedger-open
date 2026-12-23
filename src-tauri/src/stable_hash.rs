//! 持久身份与内容指纹用的哈希：FNV-1a、SHA-256，以及字节转小写十六进制。
//!
//! FNV-1a 决定两类**持久身份**，改了不会有任何编译错误，但会静默改变行为：
//!
//! - 网关行的行 id（`gateway_overlay::row_id`）：明细游标依赖它跨刷新保持稳定，算法一变
//!   已存游标就指向别的行；
//! - 「这一小时 / 这一份快照有没有变」的内容指纹（`gateway_cloud::fingerprint`、
//!   外部账本导入、`peer_shared`）：判重错了会反复重传云端，或者把该传的更新吞掉。
//!
//! SHA-256 的十六进制用于设备 ID、配置版本、价格表与备份校验，同样落盘或上云。
//! 加盐前缀（`tokenledger-…-v1\n…`）留在各自模块里，那是各份契约自己的知识。
//!
//! 算法、位宽、种子与大小写只在这里定义。

use sha2::{Digest, Sha256};

const FNV_OFFSET_BASIS: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0100_0000_01b3;

/// FNV-1a 64 位。调用方自己决定怎么用这 64 位（取低 63 位、转十六进制、比较相等）。
pub(crate) fn fnv1a(bytes: &[u8]) -> u64 {
    let mut hash = FNV_OFFSET_BASIS;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(FNV_PRIME);
    }
    hash
}

/// FNV-1a 64 位的 16 位十六进制小写形式，用于内容指纹。
pub(crate) fn fnv1a_hex(text: &str) -> String {
    format!("{:016x}", fnv1a(text.as_bytes()))
}

/// 字节的小写十六进制，每字节两位。
pub(crate) fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(DIGITS[usize::from(byte >> 4)] as char);
        out.push(DIGITS[usize::from(byte & 0x0f)] as char);
    }
    out
}

/// SHA-256 的 64 位小写十六进制。
pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

/// SHA-256 前 `n_bytes` 个**字节**的十六进制，得到 `2 * n_bytes` 个字符。
pub(crate) fn sha256_hex_prefix(bytes: &[u8], n_bytes: usize) -> String {
    hex(&Sha256::digest(bytes)[..n_bytes])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_and_hex_match_the_published_vectors() {
        assert_eq!(hex(&[0x00, 0x0f, 0xa0, 0xff]), "000fa0ff");
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(sha256_hex_prefix(b"abc", 4), "ba7816bf");
        assert_eq!(
            sha256_hex_prefix(b"abc", 16),
            "ba7816bf8f01cfea414140de5dae2223"
        );
    }

    /// 这几个值是从旧实现原样抄下来的：改动算法会让它们变，从而提醒这里不是随便挑的常量。
    #[test]
    fn matches_the_values_the_previous_inline_implementations_produced() {
        assert_eq!(fnv1a(b""), 0xcbf2_9ce4_8422_2325);
        assert_eq!(fnv1a_hex(""), "cbf29ce484222325");
        assert_eq!(fnv1a_hex("a"), "af63dc4c8601ec8c");
        assert_eq!(fnv1a_hex("foobar"), "85944171f73967e8");
    }

    #[test]
    fn hex_is_sixteen_lowercase_hex_digits() {
        let hex = fnv1a_hex("gateway-row-1");
        assert_eq!(hex.len(), 16);
        assert!(hex
            .chars()
            .all(|ch| ch.is_ascii_hexdigit() && !ch.is_ascii_uppercase()));
    }
}
