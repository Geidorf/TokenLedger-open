//! FNV-1a 的唯一定义。
//!
//! 这个 hash 决定两类**持久身份**，改了不会有任何编译错误，但会静默改变行为：
//!
//! - 网关行的行 id（`gateway_overlay::row_id`）：明细游标依赖它跨刷新保持稳定，算法一变
//!   已存游标就指向别的行；
//! - 「这一小时 / 这一份快照有没有变」的内容指纹（`gateway_cloud::fingerprint`、
//!   `magpie_import`、`peer_shared`）：判重错了会反复重传云端，或者把该传的更新吞掉。
//!
//! 此前有四份各自展开的循环实现，注释里写着「和另一处一样的 hash」——那种一致性没有任何
//! 机器保证。算法、位宽与种子只在这里定义。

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

#[cfg(test)]
mod tests {
    use super::*;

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
