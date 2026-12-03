# Fluxo — entregas

## Dashboard e navegação
- [x] Painel responsivo com saldo, totais a pagar e receber, valores pagos e recebidos, pendências, vencimentos e visualizações de entradas e saídas.
- [x] Menu lateral no computador e navegação adaptada para celular, com feedback visual e animações leves.
- [x] Indicadores e gráficos recalculados a partir dos lançamentos da conta atual.

## Lançamentos financeiros
- [x] Cadastro, edição, exclusão e mudança de status para contas a pagar e a receber.
- [x] Identificação automática de pendentes, pagos, recebidos, vencidos e atrasados conforme status e datas.
- [x] Filtros e pesquisa por situação, tipo, nome ou descrição.
- [x] Valores em formato brasileiro, validação de valor positivo e proteção de texto exibido.

## Histórico e relatórios
- [x] Histórico reunindo entradas e saídas com tipo, valor, data, categoria e situação.
- [x] Resumo mensal com receitas, despesas, resultado e comparação entre meses, com exportação direta em PDF.

## Persistência e contas
- [x] Dados persistidos localmente no navegador e indicadores recalculados automaticamente sem servidor ou banco.
- [x] Cadastro e login local com senha, sessão persistente e avatar do usuário.
- [x] Isolamento dos lançamentos entre contas locais.

## Banco de dados
- [x] Banco MySQL gerenciado habilitado no projeto.
- [x] Contas, autenticação, sessões e lançamentos persistidos no servidor com isolamento por usuário.
- [x] Migração compatível dos dados locais existentes para o banco no primeiro login.

## Detalhes e tendências
- [x] Cartões “A receber” e “A pagar” clicáveis, com abertura de uma página detalhada mantendo o isolamento da conta autenticada.
- [x] Página detalhada com valor em aberto, quantidade de pendências, seleção de ano, estado vazio e gráfico de linha mensal calculado a partir dos lançamentos reais do banco.
