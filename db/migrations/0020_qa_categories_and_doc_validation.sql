BEGIN;

UPDATE public.categories
SET name = 'Аксессуары'
WHERE translate(lower(trim(name)), 'c', 'с') = 'акссесуары';

CREATE OR REPLACE FUNCTION public.fn_validate_stock_doc_line()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.cost IS NOT NULL AND NEW.cost < 0 THEN
      RAISE EXCEPTION 'Цена закупки не может быть отрицательной (cost < 0)';
        END IF;
          IF NEW.qty IS NOT NULL AND NEW.qty < 0 THEN
              RAISE EXCEPTION 'Количество не может быть отрицательным (qty < 0)';
                END IF;
                  IF NEW.counted IS NOT NULL AND NEW.counted < 0 THEN
                      RAISE EXCEPTION 'Факт инвентаризации не может быть отрицательным (counted < 0)';
                        END IF;
                          RETURN NEW;
                          END;
                          $$;

                          DROP TRIGGER IF EXISTS trg_validate_stock_doc_line ON public.stock_doc_lines;
                          CREATE TRIGGER trg_validate_stock_doc_line
                          BEFORE INSERT OR UPDATE ON public.stock_doc_lines
                          FOR EACH ROW
                          EXECUTE FUNCTION public.fn_validate_stock_doc_line();

                          CREATE OR REPLACE FUNCTION public.fn_validate_stock_doc_post()
                          RETURNS trigger
                          LANGUAGE plpgsql
                          AS $$
                          BEGIN
                            IF NEW.status::text = 'posted'
                                 AND (TG_OP = 'INSERT' OR OLD.status::text IS DISTINCT FROM 'posted')
                                      AND coalesce(NEW.type::text, '') <> 'inventory' THEN
                                          IF EXISTS (
                                                SELECT 1
                                                      FROM public.stock_doc_lines l
                                                            WHERE l.doc_id = NEW.id
                                                                    AND coalesce(l.qty, 0) <= 0
                                                                        ) THEN
                                                                              RAISE EXCEPTION 'Во всех строках проводимого документа количество должно быть больше нуля (qty > 0)';
                                                                                  END IF;
                                                                                    END IF;
                                                                                      RETURN NEW;
                                                                                      END;
                                                                                      $$;

                                                                                      DROP TRIGGER IF EXISTS trg_validate_stock_doc_post ON public.stock_docs;
                                                                                      CREATE TRIGGER trg_validate_stock_doc_post
                                                                                      BEFORE INSERT OR UPDATE ON public.stock_docs
                                                                                      FOR EACH ROW
                                                                                      EXECUTE FUNCTION public.fn_validate_stock_doc_post();

                                                                                      COMMIT;
                                                                                      