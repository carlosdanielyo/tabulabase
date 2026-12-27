# Tabulabase — protótipo Android de testes

App nativo Android simples, em Java, que abre exatamente o site público já existente: <https://carlosdanielyo.github.io/tabulabase/>. Este diretório é isolado do site: não muda páginas, banco de dados, autenticação ou configuração de publicação.

## Escopo

- `applicationId`/namespace provisório: `io.github.carlosdanielyo.tabulabase` (o APK debug usa o sufixo `.debug`).
- `minSdk 24`, `targetSdk 36`, Java 17, Android Gradle Plugin 8.13.0.
- WebView só permite navegação superior HTTPS no host `carlosdanielyo.github.io` e dentro de `/tabulabase`. Outros links HTTPS com porta padrão só abrem em Custom Tab/navegador depois de confirmação; esquemas diferentes, portas não padrão, `file:`, `content:` e HTTP são bloqueados.
- Para o site funcionar, sub-recursos HTTPS (por exemplo, APIs e arquivos externos que o próprio site usa) continuam permitidos. Não há bridge JavaScript, acesso a arquivos locais, conteúdo misto ou depuração remota.
- Avatar usa o seletor de documentos do Android (`ACTION_OPEN_DOCUMENT`, `image/*`); não pede permissões de fotos/armazenamento.
- Cookies e estado da WebView são mantidos para restaurar a sessão. Sem rede, aparece uma mensagem e botão de nova tentativa. A versão atual continua dependente da internet; não oferece modo offline.
- Ícone musical vetorial provisório criado para este protótipo; não é arte final de marca.

## Build e artefatos de teste

O workflow `.github/workflows/android-prototype.yml` roda em push para branches `android-prototype/**`, compila o APK debug e o bundle release sem assinatura, verifica a ausência de entradas de assinatura no AAB e publica ambos como artefato de Actions por 14 dias. Ele usa apenas ações públicas e permissões de leitura do repositório. Não assina builds, publica versão, cria Release ou envia app à Play Store.

Para instalar um APK de teste depois que a execução do workflow terminar, baixe o artefato `tabulabase-android-test-<commit>` na execução correspondente e instale `app-debug.apk` em um dispositivo Android (a instalação manual pode pedir a autorização de instalar apps para a origem escolhida). O `.aab` é unsigned e não é instalável diretamente. Este é um protótipo, não uma versão pronta para loja; revise fluxo de autenticação, OAuth, uploads de avatar, navegação e políticas de conteúdo antes de qualquer produção.

## Build local

Requer JDK 17, Android SDK Platform 36 e Gradle 8.13:

```sh
gradle --no-daemon -p android-prototype :app:assembleDebug :app:bundleRelease
```

Saídas em `android-prototype/app/build/outputs/`. Nenhuma chave de produção, credencial de assinatura ou segredo é necessário.
