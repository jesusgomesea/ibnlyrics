# Criador de fundos

Uma ferramenta que cria fundos animados e imagens para projetar atrás da letra das músicas, em telão ou painel de LED. Ela funciona no navegador: você escolhe um tema, ajusta as cores e baixa o arquivo para usar no Holyrics.

A ferramenta produz somente o fundo. A letra continua sendo colocada pelo Holyrics.

- Não precisa de instalação, conta ou mensalidade.
- Nada é enviado para a internet: o vídeo é criado no seu próprio computador.
- Os ajustes ficam guardados no navegador para a próxima vez.

## O que você precisa

- Um computador com o **Chrome** ou o **Edge** atualizado. Outros navegadores, como o Firefox, podem falhar ao criar o vídeo; nesse caso a ferramenta avisa, e a exportação de imagem continua disponível.
- O endereço do site publicado, ou uma cópia deste projeto aberta pelo [servidor local](#abrir-no-seu-computador).

## Como usar

1. **Escolha o tema**, à esquerda: Coroa, Fluido, Luzes, Papel, Folhagem, Formas ou Tecido.
2. **Painel:** escolha o molde com o formato da sua tela.
3. **Cor:** escolha uma das quatro paletas ou troque as cores de fundo, principal e destaque.
4. **Movimento:** ajuste a velocidade, a intensidade e a textura. "Variar desenho" sorteia outra composição do mesmo tema.
5. **Leitura:** veja o aviso. "Boa leitura" quer dizer que letras brancas aparecem bem no centro da tela durante todo o vídeo. Se aparecer "Escureça o centro", aumente o controle "Escurecer centro".
6. **Exporte** o vídeo ou a imagem.

Abaixo da prévia, você pode pausar a animação e mostrar uma letra de exemplo ou a grade de módulos do painel. A letra e a grade servem só para conferir e nunca saem no arquivo.

"Restaurar tema" volta o tema escolhido ao padrão. Os outros temas e o painel não mudam.

### Moldes

| Molde | Tamanho do arquivo |
|---|---|
| Telão 16:9 | 1920 x 1080 |
| LED 3 x 2 m | 1620 x 1080 |
| LED 4 x 2 m | 1920 x 960 |
| LED 4 x 3 m | 1440 x 1080 |
| LED 5 x 3 m | 1800 x 1080 |
| LED 6 x 2 m | 1920 x 640 |
| LED lateral 1 x 3 m | 360 x 1080 |
| Personalizado | calculado pelas suas medidas |

No **Personalizado**, informe a largura e a altura em metros e o pitch em milímetros. Pitch é a distância entre os pontos de luz do painel; "P3.9", por exemplo, quer dizer 3,9 mm. Quem alugou ou instalou o painel sabe informar.

Em **Tamanho do arquivo**:

- **Ajustado** é o recomendado: o maior tamanho que mantém o formato do painel.
- **Pixels do painel** usa a quantidade exata de pontos de luz do painel. Só aparece disponível quando o painel tem um tamanho compatível.

### Exportar

- **Exportar vídeo** cria um MP4 de 16 segundos, sem som, que repete sem corte visível. Dá para acompanhar o progresso e cancelar.
- **Exportar imagem** cria um PNG do instante que está na prévia. Pause a animação para escolher o momento.

Os arquivos vão para a pasta de downloads do navegador, com o nome do tema, o molde, a data e a hora.

## Usar no Holyrics

1. Guarde o arquivo em uma pasta fixa do computador da projeção. Se ele mudar de lugar, o programa pode não encontrá-lo.
2. No Holyrics, abra a parte de temas e adicione o arquivo como plano de fundo, em vídeo ou imagem.
3. Escolha esse plano de fundo no tema usado pela letra.
4. Projete uma música e confira na tela real antes do culto: o formato, a leitura da letra e a repetição do vídeo.

Os nomes dos menus mudam conforme a versão. O passo a passo oficial está nas [perguntas frequentes](https://holyrics.com.br/tips/faq.html) e nos tutoriais do Holyrics.

O que já foi testado: um vídeo do molde LED 3 x 2 m manteve a proporção no Holyrics. Os outros moldes ainda não foram conferidos nele.

**Se o vídeo travar.** Os vídeos têm 12 Mbps (12000 kbps), para preservar os detalhes. As perguntas frequentes do Holyrics avisam que vídeos de 1920 x 1080 ou mais, com taxa acima de 5000, podem sobrecarregar o computador. Nesse caso, reduza a taxa do vídeo no próprio Holyrics, como explicado lá, ou use a imagem.

**Se a tela do palco mostrar o fundo parado.** Segundo o Holyrics, por padrão o vídeo de fundo roda apenas na tela do público.

## Abrir no seu computador

É preciso ter o [Node.js](https://nodejs.org/) 24.2 ou mais novo. Não há mais nada a instalar.

Na pasta do projeto, execute:

```
node tools/serve.mjs
```

Abra no navegador o endereço que aparecer, normalmente `http://127.0.0.1:5173`. Para encerrar, pressione Ctrl+C. Abrir o `index.html` com dois cliques não funciona.

## Publicar no Netlify

1. Envie o projeto para um repositório no GitHub.
2. No Netlify, crie um site a partir desse repositório.
3. Deixe o comando de build vazio e use `site` como pasta de publicação. O arquivo `netlify.toml` já define isso.
4. Publique. Depois disso, cada envio para a branch de produção atualiza o site.

O `netlify.toml` também define os cabeçalhos de segurança, que impedem a página de carregar qualquer coisa de outros endereços. O servidor local usa os mesmos.

## Para quem vai mexer no código

HTML, CSS e JavaScript em módulos nativos, sem dependências e sem etapa de build. Os temas são desenhados com WebGL2, e o vídeo é codificado com WebCodecs.

### Testes

```
node --test "tests/unit/*.test.js"
node tools/test-browser.mjs
```

O segundo comando abre o Chrome ou o Edge instalado, sem janela, e leva alguns minutos, porque desenha e exporta vídeos de verdade. Para rodar só uma parte, informe um trecho do nome do arquivo: `node tools/test-browser.mjs editor`. Se o navegador estiver em outro lugar, informe o caminho na variável `CHROME_PATH`.

### Estrutura

```
netlify.toml          pasta publicada e cabeçalhos de segurança
site/                 tudo o que é publicado
  index.html
  assets/fonts/       fonte Oxanium e sua licença
  styles/             cores e medidas, disposição da página, controles
  src/
    panels.js         moldes e tamanhos
    settings.js       ajustes e memória do navegador
    legibility.js     contraste no centro da tela
    render/           desenho com WebGL2
    themes/           um arquivo por tema; index.js define a ordem
    export/           vídeo, imagem e o empacotador MP4
    ui/               editor
tests/unit/           testes que rodam no Node
tests/browser/        testes de imagem, vídeo e editor, no navegador
tools/                servidor local e executor dos testes no navegador
```

O Netlify diferencia maiúsculas de minúsculas nos nomes de arquivos, mesmo que o Windows não diferencie. Um dos testes confere isso.

## Licença da fonte

A fonte Oxanium é distribuída sob a SIL Open Font License 1.1. O texto está em [`site/assets/fonts/OFL.txt`](site/assets/fonts/OFL.txt).
