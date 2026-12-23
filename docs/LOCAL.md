# Chat pessoal na sua máquina

O chat responde conforme as suas regras, consulta repositórios Git e cria, altera e executa
arquivos no seu computador. Leitura é automática; **gravar, clonar e executar pedem sua aprovação**.

## Requisitos

Git, Node.js 22+, Docker Desktop (aberto) e uma chave do
[Vercel AI Gateway](https://vercel.com/ai-gateway). Reserve cerca de 1,5 GB para os repositórios
padrão e o índice.

## Primeira vez

[WINDOWS PowerShell]
```powershell
npm install -g pnpm@9.12.3
git clone https://github.com/boi403/chatbot.git
cd chatbot
pnpm install
pnpm local          # cria o .env.local e para, pedindo a chave
notepad .env.local  # preencha AI_GATEWAY_API_KEY
pnpm local:repos    # baixa e indexa os repositórios
pnpm local          # abre em http://localhost:3000
```

Nos dias seguintes basta `pnpm local`. Crie uma conta em `/register` (fica só no seu banco local)
para manter o histórico; como convidado ele depende do cookie do navegador.

## O que personalizar

| O quê | Onde |
| --- | --- |
| Como o chat responde | `INSTRUCOES.md` na pasta de trabalho; vale já na próxima mensagem |
| Pasta que o chat acessa | `LOCAL_WORKSPACE_DIR` no `.env.local` (padrão: `../chatbot-workspace`) |
| Repositórios | `local.repos.json`, depois `pnpm local:repos` |
| Banco externo (Neon, Supabase) | `POSTGRES_URL` no `.env.local`; o Docker deixa de ser necessário |

Em `local.repos.json`, `paths` baixa só algumas pastas e `index` diz quais arquivos `.md` e `.pdf`
entram na busca. Repositórios pequenos também podem ser clonados pelo chat: *"clone https://github.com/..."*.
`pnpm local:repos` não altera um repositório já baixado. Para mudar `paths` ou atualizar os textos,
apague a pasta dele e rode de novo.

## PDFs

- **Anexar na conversa**: clique no clipe, escolha o PDF e pergunte. Ele fica em `documentos/` e não é
  preciso Vercel Blob. Limite de 50 MB.
- **Pasta `documentos`**: copie os PDFs para `chatbot-workspace/documentos` e peça *"leia
  documentos/contrato.pdf"*. Vale também para PDFs dentro dos repositórios.
- **Pesquisar em todos**: `pnpm local:repos documentos` inclui os PDFs dessa pasta na mesma busca das
  leis, em segundos. Rode de novo quando adicionar arquivos.

O chat cita a página. PDF **escaneado** (só imagem) não tem texto: o chat avisa, e é preciso passar
OCR antes (por exemplo, com o OCRmyPDF). Tabelas perdem o alinhamento, então confira valores no
original. PDF com senha precisa ser salvo sem senha.

## Repositórios configurados

**`ctresb/leis`**: tem cerca de 1,5 milhão de arquivos (30 GB) e caminhos longos demais para o
Windows, por isso só parte dele é baixada: Constituição, leis ordinárias e complementares, emendas,
decretos-lei (CLT, Código Penal), jurisprudência e instruções normativas da Receita. Ficam de fora
decretos, medidas provisórias, portarias e normas estaduais e municipais.

> ⚠️ **Confira sempre a fonte oficial.** O acervo é uma conversão automática e nem todo texto está
> completo ou atualizado. A LC 214/2025 (IBS/CBS) contém apenas a republicação das partes vetadas,
> não a lei inteira, e outras 21 normas trazem a mesma frase de republicação. O texto integral está
> em https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm: salve a página como PDF em
> `documentos` e rode `pnpm local:repos documentos` para incluí-la na busca.

**`ReceitaFederal/calculadora-rtc-gerador-danfse`**: serviço em Go que gera o PDF do DANFSe a partir
do XML da NFS-e. Para executá-lo instale o Go na versão indicada no README dele.

## Usar com o Antigravity

Abra `chatbot` para melhorar o próprio chat, ou `chatbot-workspace` para trabalhar nos repositórios.
Os dois leem os mesmos arquivos, então o que o chat grava aparece no editor.

## Segurança

- As ferramentas locais só existem com `pnpm local`, que escuta apenas em `127.0.0.1`. `pnpm dev` e
  os builds de produção (VPS, Vercel) não as habilitam.
- Arquivos: restritos à pasta de trabalho. `.git`, `.env`, chaves privadas e atalhos para fora dela
  são bloqueados.
- **Comandos aprovados rodam com os seus poderes de usuário** e podem sair da pasta. Leia antes de
  aprovar, principalmente em repositórios de terceiros. As chaves do chat não são repassadas a eles.
- O que o chat lê é enviado ao provedor de IA escolhido. Não coloque dados sigilosos na pasta.

## Limitações

- Modelos de raciocínio ("Reasoning" no seletor) não usam ferramentas: escolha outro modelo.
- Anexar imagens (JPEG/PNG) exige `BLOB_READ_WRITE_TOKEN` (Vercel Blob).
- Comandos que não terminam (servidores) são encerrados no tempo limite.

## Testes

```bash
pnpm test:unit
```
