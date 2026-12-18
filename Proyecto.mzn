% Lectura de Datos
int: n; %Número total de personas
int: m; %Número de opiniones posibles
array[1..m] of int: p; %distribución inicial de personas por opinión.
array[1..m] of float: v; % valor real correspondiente a cada opinión.
array[1..m] of float: ce; %costo extra de llegar a una opinión inicialmente vacía.
array[1..m,1..m] of float: c; %costo de mover una persona de la opinión i a la opinión j.
float: ct; %costo máximo permitido.
int: maxM; %máximo número de movimientos permitidos.

% Parámetro derivado
array[1..m] of int: delta = [bool2int(p[j] == 0) | j in 1..m];

%Variable de decisión
array[1..m,1..m] of var 0..n: x; %cantidad de personas que se moverán desde la opinión i hacia la opinión j.

%Variable auxiliar: distribución final
array[1..m] of var 0..n: q; %cantidad de personas que tendrán la opinión j después de realizar los movimientos

%Variables auxiliares para la funcion objetivo
array[1..m] of var 0..1: y; % y[k]=1 si k es el centro elegido
array[1..m,1..m] of var 0..n: z; % z[j,k] = personas del grupo j contadas respecto al centro k

%Restricciones
constraint assert(sum(p) = n, "sum(p) debe ser igual a n");

%R1: Costo total
constraint sum(i in 1..m, j in 1..m)((c[i,j] * (1 + int2float(p[i]) / n) + delta[j] * ce[j]) * x[i,j]) <= ct;

%R2: Movimientos
constraint sum(i in 1..m, j in 1..m)(abs(j-i) * x[i,j]) <= maxM;

%R3: Salidas no superan la distribucion lineal
constraint forall(i in 1..m)(sum(j in 1..m)(x[i,j]) <= p[i]);

% R4: los movimientos de una opinión hacia sí misma deben ser cero.
constraint forall(i in 1..m)(x[i,i] = 0);

%Distribución final
constraint forall(j in 1..m)(q[j] = p[j] - sum(k in 1..m)(x[j,k]) + sum(i in 1..m)(x[i,j]));

%Restricciones de las variables auxiliares para la funcion obejtivo
%Elegir exactamente un centro
constraint sum(k in 1..m)(y[k]) = 1;
constraint forall(j in 1..m, k in 1..m)(z[j,k] <= q[j]);
constraint forall(j in 1..m, k in 1..m)(z[j,k] <= n * y[k]);
constraint forall(j in 1..m, k in 1..m)(z[j,k] >= q[j] - n * (1 - y[k]));

%Función objetivo
solve minimize sum(j in 1..m, k in 1..m)(abs(v[j] - v[k]) * z[j,k]);

output ["x = ", show2d(x), "\n", "q = ", show(q), "\n", "Pol = ", show(sum(j in 1..m, k in 1..m)(abs(v[j]-v[k]) * z[j,k])), "\n"];
