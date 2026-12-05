# Atualização financeira completa do Fluxo

## Objetivo
Evoluir o Fluxo atual, sem criar outro aplicativo, para uma ferramenta de organização financeira familiar com saldo atual e previsto, alertas de compromissos e lançamentos recorrentes.

## Decisões de implementação
- Preservar autenticação, isolamento por usuário, identidade visual e todos os lançamentos existentes.
- Manter o saldo atual como receitas recebidas menos despesas pagas, permitindo valores negativos.
- Calcular saldo previsto como saldo atual + receitas pendentes - despesas pendentes, sem contabilizar novamente itens já realizados.
- Armazenar recorrências em estrutura própria e gerar ocorrências com índice único por recorrência para impedir duplicidade.
- Exibir alertas para contas a pagar pendentes, vencidas, vencendo hoje ou nos próximos sete dias.
- Usar a mesma API server-side e o MySQL gerenciado já habilitados no projeto.

## Etapas
1. Migrar o banco de forma aditiva e implementar geração idempotente de recorrências.
2. Expor no frontend os cálculos de saldo previsto, compromissos e alertas.
3. Atualizar o dashboard com resumo financeiro e seção “Atenção financeira”.
4. Ampliar o formulário de lançamentos para criar, editar e cancelar recorrências.
5. Validar cálculos, isolamento, responsividade, endpoints e preservação dos dados.

## Estrutura existente preservada
- `src/main.js`: interface, navegação, cálculos derivados e chamadas à API.
- `src/styles.css`: identidade visual e responsividade.
- `server.js`: autenticação, API de lançamentos, MySQL e geração de PDF.
- `fluxo_users` e `fluxo_entries`: dados atuais mantidos.
