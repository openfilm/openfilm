# What the Windows installer says when it did not install OpenFilm (build/installer.nsh OpenFilmFail), in the language
# the installer shows: the app's own five (en, zh-CN, es, ja, ko). Chinese in either script reads the zh-CN words, any
# other language the English. Shown only when the installer runs with a window; a silent update writes the reason to
# the app's logs\install.log instead.
#
# In: $OpenFilmFailure (space | busy | unpack | folder) and $OpenFilmDetail, $OpenFilmDetail2 (installer.nsh says what
# each holds). Out: $OpenFilmWords.
!macro OpenFilmFailureWordsFunction
  Function OpenFilmFailureWords
    Push $0
    Push $1
    IntOp $0 $LANGUAGE & 0x3FF
    ${If} $0 = 4
      StrCpy $OpenFilmWords "${PRODUCT_NAME} ${VERSION} 没有装上，$INSTDIR 里的内容没有任何改动。"
      ${If} $OpenFilmFailure == "space"
        StrCpy $1 "安装需要所在磁盘有 $OpenFilmDetail GB 可用空间，现在只有 $OpenFilmDetail2 GB。腾出一些空间后再安装一次。"
      ${ElseIf} $OpenFilmFailure == "busy"
        StrCpy $1 "${PRODUCT_NAME} 的一个文件正在被使用：$OpenFilmDetail$\r$\n退出 ${PRODUCT_NAME} 和它打开的程序，然后再安装一次。"
      ${ElseIf} $OpenFilmFailure == "unpack"
        StrCpy $1 "有些文件没能写进去（$OpenFilmDetail）。可能是安全软件拦下了：在安全软件里允许 ${PRODUCT_NAME} 后再安装一次。"
      ${Else}
        StrCpy $1 "无法写入 $OpenFilmDetail。请重新安装，选一个可以写入的文件夹。"
      ${EndIf}
    ${ElseIf} $0 = 10
      StrCpy $OpenFilmWords "${PRODUCT_NAME} ${VERSION} no se instaló y no se cambió nada en $INSTDIR."
      ${If} $OpenFilmFailure == "space"
        StrCpy $1 "La instalación necesita $OpenFilmDetail GB libres en ese disco y hay $OpenFilmDetail2 GB. Libera espacio y vuelve a instalar."
      ${ElseIf} $OpenFilmFailure == "busy"
        StrCpy $1 "Un archivo de ${PRODUCT_NAME} está en uso: $OpenFilmDetail$\r$\nSal de ${PRODUCT_NAME} y de lo que haya abierto, y vuelve a instalar."
      ${ElseIf} $OpenFilmFailure == "unpack"
        StrCpy $1 "No se pudieron escribir todos sus archivos ($OpenFilmDetail). Puede que un programa de seguridad los haya bloqueado: permite ${PRODUCT_NAME} en él y vuelve a instalar."
      ${Else}
        StrCpy $1 "No se puede escribir en $OpenFilmDetail. Vuelve a instalar en una carpeta en la que puedas escribir."
      ${EndIf}
    ${ElseIf} $0 = 17
      StrCpy $OpenFilmWords "${PRODUCT_NAME} ${VERSION} はインストールされませんでした。$INSTDIR の中身は何も変わっていません。"
      ${If} $OpenFilmFailure == "space"
        StrCpy $1 "インストールには、このドライブに $OpenFilmDetail GB の空きが必要ですが、空きは $OpenFilmDetail2 GB です。空きを増やしてから、もう一度インストールしてください。"
      ${ElseIf} $OpenFilmFailure == "busy"
        StrCpy $1 "${PRODUCT_NAME} のファイルが使用中です：$OpenFilmDetail$\r$\n${PRODUCT_NAME} とそれが開いたプログラムを終了してから、もう一度インストールしてください。"
      ${ElseIf} $OpenFilmFailure == "unpack"
        StrCpy $1 "一部のファイルを書き込めませんでした（$OpenFilmDetail）。セキュリティソフトにブロックされた可能性があります。そのソフトで ${PRODUCT_NAME} を許可してから、もう一度インストールしてください。"
      ${Else}
        StrCpy $1 "$OpenFilmDetail に書き込めません。書き込めるフォルダーを選んで、もう一度インストールしてください。"
      ${EndIf}
    ${ElseIf} $0 = 18
      StrCpy $OpenFilmWords "${PRODUCT_NAME} ${VERSION}을(를) 설치하지 못했어요. $INSTDIR 안의 내용은 바뀌지 않았어요."
      ${If} $OpenFilmFailure == "space"
        StrCpy $1 "설치하려면 이 드라이브에 $OpenFilmDetail GB의 여유 공간이 필요한데 지금은 $OpenFilmDetail2 GB예요. 공간을 확보한 뒤 다시 설치해 주세요."
      ${ElseIf} $OpenFilmFailure == "busy"
        StrCpy $1 "${PRODUCT_NAME} 파일 하나가 사용 중이에요: $OpenFilmDetail$\r$\n${PRODUCT_NAME}와(과) 그 프로그램이 연 것을 모두 종료한 뒤 다시 설치해 주세요."
      ${ElseIf} $OpenFilmFailure == "unpack"
        StrCpy $1 "일부 파일을 쓰지 못했어요($OpenFilmDetail). 보안 프로그램이 막았을 수 있어요. 그 프로그램에서 ${PRODUCT_NAME}을(를) 허용한 뒤 다시 설치해 주세요."
      ${Else}
        StrCpy $1 "$OpenFilmDetail에 쓸 수 없어요. 쓸 수 있는 폴더를 골라 다시 설치해 주세요."
      ${EndIf}
    ${Else}
      StrCpy $OpenFilmWords "${PRODUCT_NAME} ${VERSION} was not installed, and nothing in $INSTDIR was changed."
      ${If} $OpenFilmFailure == "space"
        StrCpy $1 "The installation needs $OpenFilmDetail GB free on that drive, which has $OpenFilmDetail2 GB. Free up some space, then install again."
      ${ElseIf} $OpenFilmFailure == "busy"
        StrCpy $1 "A file of ${PRODUCT_NAME} is in use: $OpenFilmDetail$\r$\nQuit ${PRODUCT_NAME} and anything it started, then install again."
      ${ElseIf} $OpenFilmFailure == "unpack"
        StrCpy $1 "Not all of its files could be written ($OpenFilmDetail). A security program may have stopped them: allow ${PRODUCT_NAME} in it, then install again."
      ${Else}
        StrCpy $1 "It cannot write to $OpenFilmDetail. Install again, into a folder you can write to."
      ${EndIf}
    ${EndIf}
    StrCpy $OpenFilmWords "$OpenFilmWords$\r$\n$\r$\n$1"
    Pop $1
    Pop $0
  FunctionEnd
!macroend
