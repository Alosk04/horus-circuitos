# Horus Circuitos

Simulador didático de circuitos elétricos em HTML, CSS e JavaScript. Monte circuitos arrastando componentes, conecte terminais com fios e acompanhe tensão, corrente e potência em tempo real. Com a queima ativada, componentes podem ser danificados por sobretensão, sobrecorrente ou excesso de potência.

**Demo:** https://horus-circuitos.onrender.com

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Alosk04/horus-circuitos)

## Funcionalidades

- Bancada com bateria, resistor, lâmpada, chave, fusível, amperímetro e voltímetro.
- Montagem por toque ou arrastar e soltar, com encaixe em grade.
- Fios por dois toques ou gesto de arrastar.
- Edição de valores nominais, rotação e remoção de componentes.
- Solver DC por análise nodal modificada (MNA), com suporte a múltiplas ilhas.
- Leitura de tensão, corrente e potência por componente.
- Queima por sobretensão, sobrecorrente e excesso de potência, com cascata de falhas.
- Reparo individual ou de todos os componentes queimados.
- Tutorial contextual na primeira utilização.
- Persistência local da bancada, incluindo migração do formato antigo.
- Interface responsiva em português, com suporte a movimento reduzido.

## Como executar

O projeto não possui dependências nem etapa de build. Abra `index.html` diretamente no navegador ou sirva a pasta com um servidor local:

```bash
python3 -m http.server 8000
```

Depois acesse `http://localhost:8000`.

Abrir via `file://` também funciona, mas um servidor local é recomendado para testes consistentes de armazenamento e cache.

## Controles

- **Paleta**: arraste um componente para a bancada ou toque nele e depois toque no destino.
- **Fios**: toque em um terminal e depois em outro; também é possível arrastar de um terminal ao outro.
- **Seleção**: toque em um componente ou fio. Use a barra de ações para editar, girar ou apagar.
- **Ajustes**: toque longo em um componente abre a folha de edição.
- **Queima**: ative ou desative no cabeçalho. Quando ativa, falhas elétricas danificam componentes.
- **Reparar**: restaura componentes queimados e recalcula o circuito.

## Estrutura

```text
index.html      Interface e estrutura da aplicação
styles.css      Layout, temas, estados e animações
js/app.js       Estado, interação, SVG, persistência e renderização
js/solver.js    Solver MNA e avaliação de falhas
js/tutorial.js  Dicas contextuais
render.yaml     Configuração de deploy estático no Render
```

## Modelo elétrico

O solver usa análise nodal modificada para corrente contínua. Baterias são modeladas como fontes ideais com resistência interna de `0,05 Ω`; amperímetros usam `0,01 Ω` e voltímetros `1 MΩ`. Chaves e fusíveis fechados usam `1e-3 Ω`; componentes abertos ou queimados são tratados como circuito aberto.

A simulação é didática e não substitui ferramentas de análise profissional como SPICE.

## Licença

Distribuído sob a licença MIT. Consulte [LICENSE](LICENSE).
