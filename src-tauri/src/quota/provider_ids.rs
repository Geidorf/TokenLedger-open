//! 余额来源与公司额度端点的编号写法，以及凭编号认出它们。

pub(super) const BALANCE_PROVIDER_PREFIX: &str = "balance-";
pub(super) const CUSTOM_PROVIDER_PREFIX: &str = "company-openapi-";

pub(crate) fn is_balance_provider_id(provider_id: &str) -> bool {
    provider_id
        .strip_prefix(BALANCE_PROVIDER_PREFIX)
        .is_some_and(|rest| !rest.is_empty())
}

pub(super) fn config_id_from_provider_id(value: &str) -> Option<&str> {
    let id = value.strip_prefix(CUSTOM_PROVIDER_PREFIX)?;
    valid_config_id(id).then_some(id)
}

pub(super) fn valid_config_id(value: &str) -> bool {
    (8..=32).contains(&value.len())
        && value
            .chars()
            .all(|character| character.is_ascii_lowercase() || character.is_ascii_digit())
}

/// 编号属于按 API Key 读取的组织额度，而不是个人订阅。
pub(super) fn is_api_organization(provider_id: &str) -> bool {
    config_id_from_provider_id(provider_id).is_some() || is_balance_provider_id(provider_id)
}
