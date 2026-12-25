# Tabula — tablaturas da comunidade

Projeto estático em HTML, CSS e JavaScript, com Supabase Auth + PostgreSQL.

## 1. Criar o projeto Supabase
1. Crie uma conta em https://supabase.com e um projeto.
2. Abra **SQL Editor** no painel do projeto.
3. Cole e execute todo o conteúdo de `supabase-schema.sql`.
4. Em **Project Settings > API**, copie a **Project URL** e a chave **anon/public**.
5. Cole esses dois valores em `config.js`.

## 2. Configurar cadastro com nome de usuário e senha
O Supabase Auth usa e-mail como identificador nativo. Para esta primeira versão, o site transforma o nome de usuário em um endereço interno (`nome@tabula-login.com`) e autentica por esse endereço.

No painel Supabase:
1. Abra **Authentication > Providers > Email**.
2. Desative **Confirm email** (cadastro sem confirmação por e-mail).
3. Salve as alterações.

**Importante:** como esta versão não coleta e-mail real, não há recuperação de senha por e-mail. Se a pessoa esquecer a senha, será necessário implementar um fluxo administrativo de recuperação ou adicionar e-mail real ao cadastro. Não use esse modelo sintético para um serviço que precise de recuperação de conta.

## 3. Executar o site
Abra `index.html` em um navegador ou publique a pasta em qualquer hospedagem de site estático (por exemplo, Netlify, Vercel ou GitHub Pages). Para desenvolvimento, é melhor usar um servidor local simples, como a extensão Live Server do VS Code.

## 4. O que já está implementado
- Feed público com as tablaturas mais recentes.
- Busca por música, artista, descrição e autor.
- Cadastro e login por nome de usuário e senha.
- Publicação de música, artista, descrição e tablatura.
- Visualização da tablatura completa preservando espaços.
- Área de minhas tablaturas.
- Exclusão disponível apenas para o autor.
- Banco persistente e políticas RLS para proteger os dados.

## Segurança
- Use somente a chave `anon/public` no `config.js`.
- Nunca coloque a chave `service_role` no navegador.
- As políticas RLS do SQL são a proteção efetiva: esconder botões na interface não é segurança.
- Antes de abrir ao público, configure limites de uso, backups e monitoramento no Supabase.

## Próximas melhorias sugeridas
Favoritar tablaturas, comentários, categorias (violão/guitarra/baixo), filtros por afinação e dificuldade, edição de publicação, paginação e recuperação de senha por e-mail.
