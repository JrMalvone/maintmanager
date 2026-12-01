CREATE UNIQUE INDEX IF NOT EXISTS kanban_movements_reversed_unique_idx
  ON public.kanban_movements (reversed_movement_id)
  WHERE reversed_movement_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.reverse_kanban_consumption(
  p_movement_id uuid,
  p_actor_name text DEFAULT NULL::text
)
RETURNS public.kanban_movements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_orig public.kanban_movements;
  v_part public.kanban_parts;
  v_reversal public.kanban_movements;
  v_new_qty integer;
BEGIN
  IF NOT (
    public.has_role(auth.uid(), 'technician')
    OR public.has_role(auth.uid(), 'manager')
  ) THEN
    RAISE EXCEPTION 'Sem permissão para estornar baixa do Kanban';
  END IF;

  SELECT * INTO v_orig
  FROM public.kanban_movements
  WHERE id = p_movement_id
    AND movement_type = 'consumption';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Movimentação de consumo não encontrada';
  END IF;

  SELECT * INTO v_part
  FROM public.kanban_parts
  WHERE id = v_orig.part_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Peça não encontrada no Kanban';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.kanban_movements
    WHERE reversed_movement_id = p_movement_id
  ) THEN
    RAISE EXCEPTION 'Esta baixa já foi estornada';
  END IF;

  v_new_qty := v_part.current_quantity + v_orig.quantity;

  UPDATE public.kanban_parts
  SET current_quantity = v_new_qty
  WHERE id = v_part.id;

  INSERT INTO public.kanban_movements (
    part_id,
    movement_type,
    quantity,
    previous_quantity,
    new_quantity,
    order_type,
    corrective_order_id,
    preventive_order_id,
    actor_name,
    notes,
    reversed_movement_id
  )
  VALUES (
    v_part.id,
    'reversal',
    v_orig.quantity,
    v_part.current_quantity,
    v_new_qty,
    v_orig.order_type,
    v_orig.corrective_order_id,
    v_orig.preventive_order_id,
    NULLIF(BTRIM(COALESCE(p_actor_name, '')), ''),
    'Estorno de baixa em ordem de serviço',
    p_movement_id
  )
  RETURNING * INTO v_reversal;

  RETURN v_reversal;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.reverse_kanban_consumption(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reverse_kanban_consumption(uuid, text) TO authenticated, service_role;