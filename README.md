# Deslizar entre notas

Desde o Obsidian 1.16, deslizar a barra de navegação no celular alterna entre as abas abertas. Este plugin troca esse gesto: ele passa a percorrer as **últimas notas visualizadas**, em qualquer aba.

- **Deslizar para a direita:** nota vista antes.
- **Deslizar para a esquerda:** volta em direção à mais recente.
- Durante o gesto, aparece o nome da nota de destino.
- Se a nota já está aberta em outra aba, o plugin vai para essa aba. Senão, abre na aba atual.
- Percorrer o histórico não muda a ordem dele; abrir uma nota de outro jeito, sim.

Entram no histórico notas, canvas e bases (até 50). Ele fica só no aparelho.

## Ajustes

- **Deslizar entre notas:** desligado, volta o gesto original do Obsidian (abas).
- **Inverter o sentido**
- **Mostrar o nome da nota**

## Comandos

- **Nota vista antes** (`deslizar-notas:anterior`)
- **Nota vista depois** (`deslizar-notas:proxima`)

## Instalação via BRAT

`szyflinger/deslizar-notas`

## Observação

O gesto usa um recurso interno do Obsidian (`app.mobileNavbar.tabSwipe`). Se uma atualização do app mudar isso, volta a valer o gesto original e o plugin avisa nos ajustes.
