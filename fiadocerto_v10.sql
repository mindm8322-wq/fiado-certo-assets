-- FIADO CERTO v10: conta bancária em tudo que entra e sai
-- Pode rodar inteiro. Não apaga nada.
alter table produtos add column if not exists conta text;
alter table gastos add column if not exists conta text;
alter table vendas add column if not exists conta text;
alter table venda_parcelas add column if not exists conta text;

-- Conferência: deve mostrar 4 linhas
select table_name, column_name from information_schema.columns
where column_name = 'conta' and table_name in ('produtos','gastos','vendas','venda_parcelas');
