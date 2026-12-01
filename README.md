# CTSS com Transparência Multi-Camada em SDFs

Extensão acadêmica do **Cone-Traced Supersampling (CTSS)** para explorar a renderização de múltiplas superfícies semitransparentes em cenas descritas por Campos de Distância com Sinal (SDFs). O projeto compara os modos de traçado de raios, CTSS e CTSS com reconstrução de bordas, além de uma proposta de travessia SkipMask e acumulação de ocupação subpixel.

## Identificação Acadêmica

- **Instituição:** Instituto Federal do Norte de Minas Gerais (IFNMG) – Campus Montes Claros
- **Curso:** Bacharelado em Ciência da Computação
- **Disciplina:** Computação Gráfica
- **Professor:** Prof. Wagner Ferreira de Barros
- **Equipe de Discentes:**
  - André Felipe de Oliveira Lopes
  - Rafael José Braga Coelho

## Sobre o projeto original

O repositório original implementa **Cone-Traced Supersampling with Subpixel Edge Reconstruction (CTSS+SER)** em shaders HLSL/Cg no Unity. O CTSS representa o footprint de um pixel por um cone e estima a cobertura da geometria usando uma máscara de 32 posições subpixel. A SER usa informação local da superfície para reconstruir algumas arestas que a marcha cônica não resolve diretamente.

Na formulação opaca, a marcha pode terminar quando a oclusão cônica atinge o limite de parada. Portanto, a contribuição de superfícies transparentes posteriores não é acumulada pelo fluxo original.

## Modificação proposta pela equipe

Esta branch estuda transparência multi-camada em cenas SDF com duas estratégias complementares:

1. **Travessia SkipMask:** registra as camadas transparentes já atingidas e as omite das consultas SDF seguintes. As superfícies ainda não atingidas e as geometrias opacas continuam participando das consultas. A marcha continua segundo as distâncias SDF; não é usado um salto espacial fixo para atravessar a espessura do objeto.
2. **Acumulação de ocupação subpixel:** cinco planos de bits codificam contadores de ocupação para as 32 posições subpixel. A contribuição depende da opacidade e da capacidade que ainda resta em cada posição. O número efetivo de níveis é calculado adaptativamente por pixel e limitado pela configuração da cena.

O método é uma aproximação discreta de cobertura/transmitância. Ele **não calcula refração** e não deve ser interpretado como um modelo óptico completo. A propriedade `_TRANSPARENCY_K` não determina sozinha o nível efetivo em cada pixel, pois o algoritmo pode recalculá-lo adaptativamente.

## Resultados visuais

As capturas abaixo documentam o comportamento visual disponível nesta branch. As comparações são qualitativas: os arquivos não registram todos os parâmetros de captura, então confirme cena, câmera, resolução, opacidades e opções de renderização antes de atribuir diferenças exclusivamente ao algoritmo.

### Baseline e versão modificada

| Baseline | Versão Modificada |
|---|---|
| ![Versão baseline](Assets/images/versao-baseline.png) | ![Versão modificada](Assets/images/versao-modificada.png) |

### Banding / Efeito Persiana

| Transparência com Banding | Transparência Corrigida (sem Banding) |
|---|---|
| ![Transparência com banding](Assets/images/transparency_com_bandings.png) | ![Transparência sem banding](Assets/images/transparency_sem_bandings.png) |

### Cena de nove camadas e inspeção de pixel

| Cena de teste | Inspetor do pixel selecionado |
|---|---|
| ![Cena com nove camadas](Assets/images/9-camadas.png) | ![Inspetor de ocupação](Assets/images/inspector-9-camadas.png) |

No pixel exibido pelo inspetor, a captura registra `K=16`, sete amostras, ocupação `512/512`, peso de fundo `0,0%` e 71 passos. São valores **apenas do pixel selecionado nessa captura**, não estatísticas da imagem toda.

### Esquema metodológico

![Diagrama da travessia SkipMask e acumulação subpixel](Assets/images/travessia_skipmask_matriz.png)

O painel da acumulação do diagrama é ilustrativo; não representa literalmente os cinco planos de bits nem os contadores em execução.

## Requisitos

- **Unity 2022.3.62f3**, conforme `ProjectSettings/ProjectVersion.txt`.
- GPU e driver compatíveis com o alvo de shader 5.0 usado pelos shaders de cena.
- O projeto inclui as dependências Unity declaradas em `Packages/manifest.json`.

## Como abrir e executar

1. Clone ou baixe este repositório.
2. Abra o **Unity Hub** e escolha **Add project from disk**.
3. Selecione a pasta raiz deste repositório.
4. Abra com Unity **2022.3.62f3** e aguarde a importação dos assets e shaders.
5. No painel **Project**, abra uma cena em `Assets/Scenes`. Para começar, use `CTSS_transparency.unity`; outras cenas incluem `CTSS_transparency_layers.unity`, `CTSS_transparency_row.unity` e `CTSS_transparency_9layers.unity`.
6. Pressione **Play**. O HUD permite alternar modos, cenas e parâmetros interativos.

### Controles durante a execução

| Tecla | Ação |
|---|---|
| `1`–`7` | Selecionar cena: primitives, transparency, Sponza, grid, duas camadas, fileira de três camadas e nove camadas |
| `C` | Alternar CTSS |
| `E` | Alternar SER |
| `T` | Alternar o modo de transparência em uma cena transparente |
| `A` | Alternar o fator AA entre `1×1`, `2×2` e `4×4` |
| Clique direito | Inspecionar a ocupação K-bitmask do pixel selecionado |
| `R` | Restaurar a posição inicial da câmera |
| Setas | Mover a câmera; pressione `Shift` para acelerar |
| `S` | Salvar uma captura de tela |
| `B` | Abrir o painel de benchmark |
| `J`, `K`, `L` | Alternar camadas 1, 2 e 3 na cena `transparency_row` |
| `Esc` | Fechar o inspetor ou solicitar interrupção do benchmark |

## Benchmark

Durante o Play Mode, pressione `B` para abrir a suíte de benchmark. Ela desativa VSync e o limite de FPS, renderiza fora de tela e oferece resoluções 720p, 1080p e 1440p. Para cada modo, o benchmark executa aquecimento e lotes cronometrados; salva imagens e `results.csv` no diretório `benchmarks/` dentro do projeto.

No Editor, também está disponível o menu **CTSS → Run Headless 720p Benchmark (Prim + Row + 9Layers)**. O método `RunAll720p` da ferramenta de benchmark executa a lista completa de cenas a 720p. Antes de comparar medições, registre CPU, GPU, sistema operacional, driver e API gráfica. A comparação de modos deve ser feita na mesma cena e resolução.

## Estrutura útil

- `Assets/shaders/`: shaders das cenas, controles e ferramentas de inspeção/benchmark.
- `Assets/shaders/utils/render.cginc`: marcha CTSS, SkipMask e acumulação subpixel.
- `Assets/shaders/utils/sdf.cginc` e `Assets/shaders/utils/sdfs/`: consultas e funções SDF das cenas.
- `Assets/Scenes/`: cenas Unity para execução interativa.
- `Assets/images/`: diagramas e capturas ilustrativas.
- `artigo.tex` e `referencias.bib`: manuscrito acadêmico relacionado ao projeto.

## Uso de ferramentas de IA

O Luna 6 foi utilizado como apoio à redação e à formatação do artigo em LaTeX, incluindo sugestões de clareza textual e auxílio na preparação de fórmulas, imagens e tabelas. Os autores avaliaram e editaram as sugestões.

O Gemini 4 foi utilizado como apoio à pesquisa e à programação: auxiliou na compreensão do artigo original, na discussão de alternativas de implementação, na geração de cenas complexas e benchmarks e na elaboração de pseudocódigos para facilitar a abstração dos algoritmos. As decisões metodológicas, a implementação final e a interpretação dos resultados são de responsabilidade dos autores.

A imagem `article/images/travessia_skipmask_matriz.jpeg` foi gerada com o ChatGPT a partir de um prompt elaborado pelos autores.

## Referência Base

- **Artigo Original:** CHUBARAU, Andrei et al. **Cone-Traced Supersampling with Subpixel Edge Reconstruction**. *IEEE Transactions on Visualization and Computer Graphics*, v. 30, n. 5, p. 1-12, 2024. DOI: [10.1109/TVCG.2023.3343166](https://doi.org/10.1109/TVCG.2023.3343166).
- **Repositório Base (Original):** [ch-andrei/cone-traced-supersampling](https://github.com/ch-andrei/cone-traced-supersampling)
