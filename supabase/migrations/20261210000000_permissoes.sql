-- Permissões explícitas para o papel `authenticated`.
--
-- O backend roda cada requisição com `set local role authenticated`, e o RLS decide quais
-- linhas cada pessoa vê. Até aqui as migrations contavam com as permissões padrão do Supabase
-- para tabelas novas, mas um projeto pode estar sem elas (a opção de expor tabelas novas
-- automaticamente pela Data API): aí a tabela nova responde "permission denied".
-- Pode rodar mais de uma vez.

grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;

-- Tabelas criadas depois desta migration (pelo mesmo papel que roda o SQL Editor)
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;
