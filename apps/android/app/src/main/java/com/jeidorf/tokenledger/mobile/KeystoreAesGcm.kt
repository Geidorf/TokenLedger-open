package com.jeidorf.tokenledger.mobile

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * AndroidKeyStore 里的 AES-GCM 密钥：取已有的，没有就生成。
 *
 * 这段逻辑原先在 `DashboardCache`、`SessionStore`、`QuotaCache` 各写一份，只有别名不同。
 * 三份实现还带来了一处真实差异：**`SessionStore` 那份没有加锁**——两个并发调用可能都判定
 * 「密钥不存在」而各生成一次，后写的那把覆盖前一把，于是用旧密钥加密过的数据再也解不开。
 * 密钥创建是低频操作，用一把进程级锁串起来没有任何代价。
 *
 * 参数只有 `alias`：算法（AES/GCM/NoPadding）、用途与随机 IV 要求是**安全口径**，不开放给调用方
 * 覆盖，避免某处为了"兼容"放宽成 ECB 或固定 IV。
 */
internal object KeystoreAesGcm {
    private const val PROVIDER = "AndroidKeyStore"
    private val lock = Any()

    /** 取 `alias` 对应的密钥；不存在时生成一把 256 位 AES-GCM 密钥并存入 KeyStore。 */
    fun getOrCreate(alias: String): SecretKey = synchronized(lock) {
        val keyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }
        val existing = keyStore.getEntry(alias, null) as? KeyStore.SecretKeyEntry
        if (existing != null) return@synchronized existing.secretKey

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
        val spec = KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build()
        generator.init(spec)
        generator.generateKey()
    }
}
